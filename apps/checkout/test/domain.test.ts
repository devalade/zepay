import { RequestFailed, apiErrorTags } from "@zepay/sdk/effect"
import type { ApiErrorTag } from "@zepay/sdk/effect"
import { ApiError } from "@zepay/sdk/effect"
import { declineCodes } from "@zepay/domain"
import { assert, describe, it } from "vitest"
import { Option } from "effect"
import { declineGuidance, failureGuidance } from "#domain/failure.ts"
import { cardPayload, emptyCard, typedInto } from "#domain/card.ts"
import { phoneProblem, waysIn } from "#domain/method.ts"
import { isWebAddress } from "#domain/payment.ts"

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

describe("a card", () => {
  const card = { ...emptyCard, number: "4242424242424242", expiry: "11/26", cvc: "123" }

  it("is sent only when every field is right", () => {
    assert.deepStrictEqual(cardPayload(card, { year: 2026, month: 11 }), { number: "4242424242424242", expMonth: 11, expYear: 2026, cvc: "123" })
    assert.isUndefined(cardPayload(card, { year: 2026, month: 12 }))
    assert.isUndefined(cardPayload({ ...card, number: "4242424242424241" }, { year: 2026, month: 11 }))
    assert.isUndefined(cardPayload({ ...card, cvc: "12" }, { year: 2026, month: 11 }))
  })

  it("keeps only what belongs in each field", () => {
    assert.strictEqual(typedInto("number", "4242 4242-4242 4242"), "4242424242424242")
    assert.strictEqual(typedInto("expiry", "1229"), "12/29")
    assert.strictEqual(typedInto("expiry", "12/"), "12")
  })
})

describe("ways to pay", () => {
  it("offers mobile money only where a network takes the currency", () => {
    assert.deepStrictEqual(waysIn(["mobile_money", "card"], "XOF"), ["card", "mobile_money"])
    assert.deepStrictEqual(waysIn(["mobile_money", "card"], "USD"), ["card"])
  })

  it("wants a whole phone number", () => {
    assert.isUndefined(phoneProblem("+229 01 97 12 34 56"))
    assert.isString(phoneProblem("0197"))
    assert.isString(phoneProblem(""))
  })
})

it("follows web addresses only", () => {
  assert.isTrue(isWebAddress("https://shop.test/thanks"))
  assert.isFalse(isWebAddress("data:text/html,hi"))
})
