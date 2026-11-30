import { makeMoney, zero } from "@zepay/domain"
import type { FeeSchedule, Money, ProviderFee } from "@zepay/domain"

const basisPointScale = 10_000n

const amountFor = (amounts: ReadonlyArray<Money>, currency: Money["currency"]): bigint => {
  for (const entry of amounts) {
    if (entry.currency === currency) {
      return entry.amount
    }
  }
  return 0n
}

const estimate = (amount: Money, schedule: FeeSchedule): Money => {
  const percentage = (amount.amount * BigInt(schedule.basisPoints)) / basisPointScale
  const charged = percentage + amountFor(schedule.fixed, amount.currency)
  const cap = amountFor(schedule.cap, amount.currency)
  const capped = cap > 0n && charged > cap ? cap : charged
  return makeMoney(capped, amount.currency)
}

/**
 * What one attempt, refund or payout costs at one provider account. A provider
 * that reports its fee always wins. Otherwise the merchant's fee schedule gives
 * an estimate, and an account with no schedule reports `unknown` rather than a
 * made-up zero.
 */
export const feeFor = (
  attempt: { readonly amount: Money },
  schedule: FeeSchedule | undefined,
  reported: Money | undefined
): ProviderFee => {
  if (reported !== undefined) {
    return { amount: reported, source: "reported" }
  }
  if (schedule !== undefined) {
    return { amount: estimate(attempt.amount, schedule), source: "estimated" }
  }
  return { amount: zero(attempt.amount.currency), source: "unknown" }
}
