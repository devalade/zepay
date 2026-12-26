import { defaultFraudRules } from "@zepay/domain"
import type { FraudCheckInput, FraudRules } from "@zepay/domain"
import { expect, it } from "vitest"
import { fraudCheck, noFraudPast } from "../../src/index.ts"
import type { FraudPast } from "../../src/index.ts"

const input: FraudCheckInput = {
  amount: { currency: "NGN", amount: 600_000n },
  cardToken: "tok_new",
  email: "ada@example.com",
  shopperCountry: "NG",
  cardCountry: "US"
}

const rules: FraudRules = {
  ...defaultFraudRules,
  amount: { enabled: true, thresholds: [{ currency: "NGN", amount: 500_000n }] }
}

const check = (past: Partial<FraudPast>, over: Partial<FraudCheckInput> = {}, using: FraudRules = defaultFraudRules) =>
  fraudCheck({ ...input, cardCountry: "NG", ...over }, using, [], { ...noFraudPast, ...past })

it("holds a shopper whose earlier payment was fraud, and blocks after a second one", () => {
  expect(check({ fraud: 1 })).toEqual({
    score: 70,
    decision: "review",
    reasons: ["An earlier payment with this card, phone or email was fraud."]
  })
  expect(check({ fraud: 2 }).decision).toBe("block")
})

it("never holds a shopper for one dispute or refusal alone, but counts it with other signs", () => {
  expect(check({ disputed: 1 })).toMatchObject({ score: 40, decision: "allow" })
  expect(check({ disputed: 3, refused: 2 }).decision).toBe("allow")
  expect(check({ refused: 1 }, { cardCountry: "US" }).decision).toBe("block")
})

it("does not ask again about a card the seller accepted, up to that amount", () => {
  expect(check({}, { cardCountry: "US" }, rules).decision).toBe("block")
  expect(check({ approvedAmount: 600_000n }, { cardCountry: "US" }, rules)).toMatchObject({ score: 0, decision: "allow" })
  expect(check({ approvedAmount: 599_999n }, { cardCountry: "US" }, rules).decision).toBe("block")
  expect(check({ approvedAmount: 600_000n, disputed: 1 }, { cardCountry: "US" }, rules).decision).toBe("block")
})

it("knows a blocked card when it is typed again", () => {
  const blocked = { ...defaultFraudRules, blocklist: { ...defaultFraudRules.blocklist, cardTokens: ["tok_old"] } }
  expect(check({ cardTokens: ["tok_old"] }, {}, blocked).reasons).toEqual(["The card is on the blocklist."])
  expect(check({}, {}, blocked).decision).toBe("allow")
})
