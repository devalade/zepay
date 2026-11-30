import { expect, it } from "@effect/vitest"
import { makeMoney } from "@zepay/domain"
import { Effect } from "effect"
import { makeSimulatorFraudProvider } from "../src/fraud.ts"

const input = (email: string) =>
  Effect.runPromise(
    makeSimulatorFraudProvider().score({
      amount: makeMoney(5000n, "NGN"),
      email
    })
  )

it("reviews a magic review email", async () => {
  expect(await input("fraud-review@example.com")).toEqual({
    score: 70,
    reasons: ["The fraud provider asked for a review of this payment."]
  })
})

it("blocks a magic block email", async () => {
  expect(await input("fraud-block@example.com")).toEqual({
    score: 95,
    reasons: ["The fraud provider blocked this payment."]
  })
})

it("keeps a plain email at a low score", async () => {
  expect(await input("ada@example.com")).toEqual({ score: 5, reasons: [] })
})
