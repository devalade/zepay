import { noFraudPast } from "@zepay/core"
import { expect, it } from "vitest"
import { ConnectorTimeout, Timestamp, defaultFraudRules, makeMoney } from "@zepay/domain"
import type { FraudCheckInput } from "@zepay/domain"
import { Effect, Schema } from "effect"
import { scoreFraud } from "../src/fraud/score.ts"

const input: FraudCheckInput = { amount: makeMoney(5000n, "NGN") }

const checkedAt = Schema.decodeUnknownSync(Timestamp)("2026-11-30T10:00:00.000Z")

it("falls back to the built-in score when the provider fails", async () => {
  const failing = {
    name: "failing",
    score: () => Effect.fail(new ConnectorTimeout({}))
  }
  const check = await Effect.runPromise(
    scoreFraud(input, defaultFraudRules, [], noFraudPast, failing, checkedAt)
  )
  expect(check.source).toBe("provider_failed")
  expect(check.decision).toBe("allow")
  expect(check.score).toBe(0)
})

it("falls back to the built-in score when the provider times out", async () => {
  const hanging = {
    name: "hanging",
    score: () => Effect.never
  }
  const check = await Effect.runPromise(
    scoreFraud(input, defaultFraudRules, [], noFraudPast, hanging, checkedAt, 0)
  )
  expect(check.source).toBe("provider_failed")
  expect(check.decision).toBe("allow")
})

it("takes the provider score when it is higher", async () => {
  const provider = {
    name: "provider",
    score: () => Effect.succeed({ score: 70, reasons: ["The fraud provider asked for a review."] })
  }
  const check = await Effect.runPromise(
    scoreFraud(input, defaultFraudRules, [], noFraudPast, provider, checkedAt)
  )
  expect(check.source).toBe("provider")
  expect(check.score).toBe(70)
  expect(check.decision).toBe("review")
})

it("keeps the built-in score when the provider is lower", async () => {
  const provider = {
    name: "provider",
    score: () => Effect.succeed({ score: 5, reasons: [] })
  }
  const blocked = {
    ...defaultFraudRules,
    blocklist: { ...defaultFraudRules.blocklist, cardTokens: ["tok_1"] }
  }
  const check = await Effect.runPromise(
    scoreFraud({ ...input, cardToken: "tok_1" }, blocked, [], noFraudPast, provider, checkedAt)
  )
  expect(check.source).toBe("builtin")
  expect(check.score).toBe(100)
  expect(check.decision).toBe("block")
})
