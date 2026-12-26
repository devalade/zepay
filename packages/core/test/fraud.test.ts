import { expect, it } from "@effect/vitest"
import { FraudRules, defaultFraudRules, makeMoney } from "@zepay/domain"
import type { FraudCheckInput, FraudHistory } from "@zepay/domain"
import { Schema } from "effect"
import { combineFraudScores, fraudCheck } from "../src/fraud/check.ts"

const decodeRules = Schema.decodeUnknownSync(FraudRules)

const rules = (partial: unknown = {}): FraudRules => decodeRules(partial)

const input = (partial: Partial<FraudCheckInput> = {}): FraudCheckInput => ({
  amount: makeMoney(5000n, "NGN"),
  ...partial
})

const history = (...counts: FraudHistory): FraudHistory => counts

it("allows a payment no rule fires on", () => {
  expect(fraudCheck(input(), defaultFraudRules, history())).toEqual({
    score: 0,
    decision: "allow",
    reasons: []
  })
})

it("reviews an amount above its currency threshold", () => {
  const decision = fraudCheck(
    input({ amount: makeMoney(250_000n, "NGN") }),
    rules({ amount: { thresholds: [{ currency: "NGN", amount: "100000" }] } }),
    history()
  )
  expect(decision.score).toBe(60)
  expect(decision.decision).toBe("review")
  expect(decision.reasons).toEqual([
    "The amount 2500.00 NGN is above the 1000.00 NGN threshold."
  ])
})

it("keeps an amount at the threshold allowed", () => {
  const decision = fraudCheck(
    input({ amount: makeMoney(100_000n, "NGN") }),
    rules({ amount: { thresholds: [{ currency: "NGN", amount: "100000" }] } }),
    history()
  )
  expect(decision).toEqual({ score: 0, decision: "allow", reasons: [] })
})

it("counts velocity over an hour and a day", () => {
  const decision = fraudCheck(
    input({ cardToken: "tok_1" }),
    rules({ velocity: { hourlyLimit: 5, dailyLimit: 20 } }),
    history({ dimension: "card_token", value: "tok_1", hour: 5, day: 20 })
  )
  expect(decision.score).toBe(60)
  expect(decision.decision).toBe("review")
  expect(decision.reasons).toEqual([
    "Card token used 6 times in the last hour, above the limit of 5.",
    "Card token used 21 times in the last day, above the limit of 20."
  ])
})

it("ignores velocity below the limits", () => {
  const decision = fraudCheck(
    input({ email: "ada@example.com" }),
    rules({ velocity: { hourlyLimit: 5, dailyLimit: 20 } }),
    history({ dimension: "email", value: "ada@example.com", hour: 2, day: 4 })
  )
  expect(decision.score).toBe(0)
})

it("reviews a shopper country that differs from the card country", () => {
  const decision = fraudCheck(
    input({ shopperCountry: "NG", cardCountry: "US" }),
    defaultFraudRules,
    history()
  )
  expect(decision.score).toBe(60)
  expect(decision.decision).toBe("review")
  expect(decision.reasons).toEqual([
    "The shopper country NG differs from the card country US."
  ])
})

it("notes a phone number from another country without holding the payment", () => {
  const decision = fraudCheck(
    input({ shopperCountry: "FR", phoneCountry: "BJ" }),
    defaultFraudRules,
    history()
  )
  expect(decision.score).toBe(30)
  expect(decision.decision).toBe("allow")
  expect(decision.reasons).toEqual(["The shopper country FR differs from the phone country BJ."])
})

it("says nothing about a country nobody knows", () => {
  const decision = fraudCheck(
    input({ shopperCountry: "XX", phoneCountry: "BJ", cardCountry: "US" }),
    defaultFraudRules,
    history()
  )
  expect(decision).toEqual({ score: 0, decision: "allow", reasons: [] })
})

it("blocks a card token on the blocklist", () => {
  const decision = fraudCheck(
    input({ cardToken: "tok_1" }),
    rules({ blocklist: { cardTokens: ["tok_1"] } }),
    history()
  )
  expect(decision).toEqual({
    score: 100,
    decision: "block",
    reasons: ["The card token is on the blocklist."]
  })
})

it("matches a blocklisted email regardless of case", () => {
  const decision = fraudCheck(
    input({ email: "Ada@Example.com" }),
    rules({ blocklist: { emails: ["ada@example.com"] } }),
    history()
  )
  expect(decision.decision).toBe("block")
})

it("matches a blocklisted phone number regardless of spacing", () => {
  const decision = fraudCheck(
    input({ phoneNumber: "+229 97 00 00 00" }),
    rules({ blocklist: { phones: ["+22997000000"] } }),
    history()
  )
  expect(decision.decision).toBe("block")
})

it("blocks a blocklisted shopper country", () => {
  const decision = fraudCheck(
    input({ shopperCountry: "ng" }),
    rules({ blocklist: { countries: ["NG"] } }),
    history()
  )
  expect(decision.decision).toBe("block")
})

it("leaves a disabled blocklist out of the decision", () => {
  const decision = fraudCheck(
    input({ cardToken: "tok_1" }),
    rules({ blocklist: { enabled: false, cardTokens: ["tok_1"] } }),
    history()
  )
  expect(decision).toEqual({ score: 0, decision: "allow", reasons: [] })
})

it("uses the merchant's own thresholds", () => {
  const strict = rules({ reviewAt: 30, blockAt: 40 })
  expect(fraudCheck(input({ shopperCountry: "NG", cardCountry: "US" }), strict, history()).decision).toBe(
    "block"
  )
  const lenient = rules({ reviewAt: 90, blockAt: 95 })
  expect(
    fraudCheck(input({ shopperCountry: "NG", cardCountry: "US" }), lenient, history()).decision
  ).toBe("allow")
})

it("takes the higher score when the provider scores higher", () => {
  const builtIn = fraudCheck(input({ cardToken: "tok_1" }), rules({ blocklist: { cardTokens: ["tok_1"] } }), history())
  const combined = combineFraudScores(
    { score: 60, decision: "review", reasons: ["The amount is above the threshold."] },
    { score: 95, reasons: ["The fraud provider blocked this payment."] },
    defaultFraudRules
  )
  expect(combined.score).toBe(95)
  expect(combined.decision).toBe("block")
  expect(combined.reasons).toEqual([
    "The amount is above the threshold.",
    "The fraud provider blocked this payment."
  ])
  expect(builtIn.decision).toBe("block")
})

it("keeps the built-in score when the provider scores lower", () => {
  const combined = combineFraudScores(
    { score: 60, decision: "review", reasons: ["The amount is above the threshold."] },
    { score: 5, reasons: [] },
    defaultFraudRules
  )
  expect(combined).toEqual({
    score: 60,
    decision: "review",
    reasons: ["The amount is above the threshold."]
  })
})

it("falls back to the built-in score when the provider does not answer", () => {
  const combined = combineFraudScores(
    { score: 60, decision: "review", reasons: ["The amount is above the threshold."] },
    undefined,
    defaultFraudRules
  )
  expect(combined.decision).toBe("review")
})
