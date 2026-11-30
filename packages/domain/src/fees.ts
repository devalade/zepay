import { Schema } from "effect"
import { Money } from "./money.ts"

export const feeSources = ["reported", "estimated", "unknown"] as const

export const FeeSource = Schema.Literals(feeSources)

export type FeeSource = typeof FeeSource.Type

/** What one provider charged, and whether the provider said so. */
export const ProviderFee = Schema.Struct({
  amount: Money,
  source: FeeSource
})

export type ProviderFee = typeof ProviderFee.Type

const maximumBasisPoints = 10_000

/**
 * A merchant's statement of what one provider account charges: a percentage in
 * basis points plus a fixed amount per currency, with an optional cap per
 * currency. An empty `fixed` or `cap` means the account charges none.
 */
export const FeeSchedule = Schema.Struct({
  basisPoints: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(maximumBasisPoints)
  ),
  fixed: Schema.Array(Money),
  cap: Schema.Array(Money)
})

export type FeeSchedule = typeof FeeSchedule.Type

export const isEmptyFeeSchedule = (schedule: FeeSchedule): boolean =>
  schedule.basisPoints === 0 && schedule.fixed.length === 0 && schedule.cap.length === 0
