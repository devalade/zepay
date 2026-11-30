import { describe, expect, it } from "@effect/vitest"
import { makeMoney } from "@zepay/domain"
import type { FeeSchedule } from "@zepay/domain"
import { feeFor } from "../src/fees.ts"

const ngn = (amount: bigint) => makeMoney(amount, "NGN")
const attempt = { amount: ngn(10_000n) }

const schedule = (overrides: Partial<FeeSchedule> = {}): FeeSchedule => ({
  basisPoints: 150,
  fixed: [{ currency: "NGN", amount: 100n }],
  cap: [],
  ...overrides
})

describe("feeFor", () => {
  it("trusts a provider-reported fee over the schedule", () => {
    expect(feeFor(attempt, schedule(), ngn(42n))).toEqual({
      amount: ngn(42n),
      source: "reported"
    })
  })

  it("estimates the percentage plus fixed amount in minor units", () => {
    expect(feeFor(attempt, schedule(), undefined)).toEqual({
      amount: ngn(250n),
      source: "estimated"
    })
  })

  it("applies a per-currency cap", () => {
    expect(
      feeFor(attempt, schedule({ basisPoints: 1000, cap: [{ currency: "NGN", amount: 500n }] }), undefined)
    ).toEqual({ amount: ngn(500n), source: "estimated" })
  })

  it("reports unknown with a zero amount when there is no schedule and no report", () => {
    expect(feeFor(attempt, undefined, undefined)).toEqual({
      amount: ngn(0n),
      source: "unknown"
    })
  })
})
