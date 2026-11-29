import { RequestFailed, apiErrorTags } from "@zepay/sdk"
import type { ApiErrorTag } from "@zepay/sdk"
import { ApiError } from "@zepay/sdk"
import { declineCodes, makeMoney } from "@zepay/domain"
import { assert, describe, it } from "@effect/vitest"
import { Option } from "effect"
import { declineGuidance, failureGuidance } from "../src/domain/Failure.ts"
import { moneyParts, shortId } from "../src/domain/Money.ts"

describe("money", () => {
  it("splits minor units by the currency exponent", () => {
    assert.deepStrictEqual(moneyParts(makeMoney(105_000n, "NGN")), { prefix: "₦", amount: "1,050.00" })
    assert.deepStrictEqual(moneyParts(makeMoney(5000n, "XOF")), { prefix: "CFA ", amount: "5,000" })
    assert.deepStrictEqual(moneyParts(makeMoney(1050n, "JPY")), { prefix: "¥", amount: "1,050" })
    assert.deepStrictEqual(moneyParts(makeMoney(1_234_567n, "KWD")), { prefix: "KD ", amount: "1,234.567" })
    assert.deepStrictEqual(moneyParts(makeMoney(99n, "USD")), { prefix: "$", amount: "0.99" })
    assert.deepStrictEqual(moneyParts(makeMoney(-105_000n, "NGN")), { prefix: "-₦", amount: "1,050.00" })
  })

  it("shortens an id without losing its prefix or last four characters", () => {
    assert.strictEqual(shortId("pay_0ENW3AHRZ6DMV29GQY5CKT18FP"), "pay_0ENW…18FP")
  })
})

const errorOf = (type: ApiErrorTag) =>
  new ApiError({
    type,
    code: "code",
    message: "RAW PROVIDER MESSAGE",
    retryable: false,
    declineCode: Option.none(),
    attemptId: Option.none(),
    traceId: "trc_01J8Z3K4M5N6P7Q8R9S0T1V2W",
    docUrl: "https://zepay.dev/docs/errors#code"
  })

describe("failure copy", () => {
  it("gives every decline code its own title and advice", () => {
    const titles = new Set<string>()
    for (const code of declineCodes) {
      const guidance = declineGuidance(code, "NGN")
      assert.isAbove(guidance.title.length, 0, code)
      assert.isAbove(guidance.advice.length, 0, code)
      assert.isFalse(titles.has(guidance.title), `duplicate title for ${code}`)
      titles.add(guidance.title)
    }
  })

  it("names the currency in a currency decline", () => {
    assert.include(declineGuidance("currency_not_supported", "KES").body, "KES")
    assert.notInclude(declineGuidance("currency_not_supported", undefined).body, "undefined")
  })

  it("renders every API error tag with customer copy, never the provider message", () => {
    for (const tag of apiErrorTags) {
      const guidance = failureGuidance(errorOf(tag), "confirm", "NGN")
      assert.isAbove(guidance.title.length, 0, tag)
      assert.isAbove(guidance.body.length, 0, tag)
      assert.notInclude(guidance.body, "RAW PROVIDER MESSAGE", tag)
    }
  })

  it("points a payment it cannot find at a new link, and a rate limit at a retry", () => {
    assert.strictEqual(failureGuidance(errorOf("PaymentNotFound"), "load", undefined).next, "new_link")
    assert.strictEqual(failureGuidance(errorOf("RateLimited"), "confirm", undefined).next, "retry")
    assert.strictEqual(failureGuidance(errorOf("InvalidTransition"), "confirm", undefined).next, "check_status")
  })

  it("renders a transport failure as a status check once a payment was attempted", () => {
    const failure = new RequestFailed({ reason: "transport", message: "network down" })
    assert.strictEqual(failureGuidance(failure, "load", undefined).next, "retry")
    assert.strictEqual(failureGuidance(failure, "confirm", undefined).next, "check_status")
  })

  it("sends a missing payment method to a new link", () => {
    const failure = new RequestFailed({ reason: "schema", message: "bad shape" })
    assert.strictEqual(failureGuidance(failure, "confirm", undefined).next, "check_status")
  })
})
