import { EventId, MerchantId, Money, isZero, subtract } from "@zepay/domain"
import type { PaymentEvent, Payout, PayoutEvent } from "@zepay/domain"
import { Option, Schema } from "effect"
import type { Payment } from "../payment/state.ts"

export const ledgerAccounts = [
  "merchant_receivable",
  "authorized",
  "captured",
  "refunded",
  "fees",
  "payouts_pending",
  "payouts"
] as const

export const LedgerAccount = Schema.Literals(ledgerAccounts)

export type LedgerAccount = typeof LedgerAccount.Type

export const ledgerDirections = ["debit", "credit"] as const

export const LedgerDirection = Schema.Literals(ledgerDirections)

export type LedgerDirection = typeof LedgerDirection.Type

export const LedgerEntry = Schema.Struct({
  eventId: EventId,
  /** The payment or payout this entry belongs to. */
  intentId: Schema.String,
  merchantId: MerchantId,
  account: LedgerAccount,
  direction: LedgerDirection,
  money: Money
})

export type LedgerEntry = typeof LedgerEntry.Type

const entry = (
  event: PaymentEvent,
  payment: Payment,
  account: LedgerAccount,
  direction: LedgerDirection,
  money: Money
): LedgerEntry => ({
  eventId: event.eventId,
  intentId: event.intentId,
  merchantId: payment.intent.merchantId,
  account,
  direction,
  money
})

const pair = (
  event: PaymentEvent,
  payment: Payment,
  debitAccount: LedgerAccount,
  creditAccount: LedgerAccount,
  money: Money
): ReadonlyArray<LedgerEntry> =>
  isZero(money)
    ? []
    : [
        entry(event, payment, debitAccount, "debit", money),
        entry(event, payment, creditAccount, "credit", money)
      ]

export const post = (event: PaymentEvent, payment: Payment): ReadonlyArray<LedgerEntry> => {
  switch (event._tag) {
    case "payment_authorized":
      return pair(event, payment, "authorized", "merchant_receivable", event.amount)
    case "payment_captured":
      return pair(event, payment, "captured", "authorized", event.amount)
    case "payment_canceled":
      return Option.match(subtract(payment.authorized, payment.captured), {
        onNone: () => [],
        onSome: (released) => pair(event, payment, "merchant_receivable", "authorized", released)
      })
    case "refund_recorded": {
      if (event.refund.state !== "succeeded") {
        return []
      }
      const refunded = pair(event, payment, "refunded", "captured", event.refund.amount)
      const fee =
        event.refund.fee === undefined
          ? []
          : pair(event, payment, "fees", "merchant_receivable", event.refund.fee.amount)
      return [...refunded, ...fee]
    }
    case "attempt_recorded":
      return event.attempt.fee === undefined
        ? []
        : pair(event, payment, "fees", "merchant_receivable", event.attempt.fee.amount)
    case "payment_recovered":
      return pair(event, payment, "captured", "authorized", event.amount)
    case "payment_created":
    case "payment_method_attached":
    case "payment_confirmed":
    case "fraud_checked":
    case "action_required":
    case "action_completed":
    case "payment_failed":
    case "recovery_scheduled":
    case "recovery_resumed":
      return []
    default: {
      const unreachable: never = event
      return unreachable
    }
  }
}

const payoutEntry = (
  event: PayoutEvent,
  payout: Payout,
  account: LedgerAccount,
  direction: LedgerDirection,
  money: Money
): LedgerEntry => ({
  eventId: event.eventId,
  intentId: event.payoutId,
  merchantId: payout.merchantId,
  account,
  direction,
  money
})

const payoutPair = (
  event: PayoutEvent,
  payout: Payout,
  debitAccount: LedgerAccount,
  creditAccount: LedgerAccount,
  money: Money
): ReadonlyArray<LedgerEntry> =>
  isZero(money)
    ? []
    : [
        payoutEntry(event, payout, debitAccount, "debit", money),
        payoutEntry(event, payout, creditAccount, "credit", money)
      ]

/**
 * An accepted payout reserves the amount against the merchant's balance until
 * the provider settles it. A success moves the reservation out; a failure that
 * followed an acceptance releases it. A payout refused before acceptance never
 * reserved anything, so it posts nothing.
 */
export const postPayout = (
  event: PayoutEvent,
  payout: Payout
): ReadonlyArray<LedgerEntry> => {
  switch (event._tag) {
    case "payout_processing":
      return payoutPair(event, payout, "merchant_receivable", "payouts_pending", payout.amount)
    case "payout_succeeded": {
      const settled = payoutPair(event, payout, "payouts_pending", "payouts", payout.amount)
      const fee =
        event.fee === undefined
          ? []
          : payoutPair(event, payout, "merchant_receivable", "fees", event.fee.amount)
      return [...settled, ...fee]
    }
    case "payout_failed": {
      const accepted = payout.attempts.some(
        (attempt) => attempt.result === "accepted" || attempt.result === "succeeded"
      )
      return accepted
        ? payoutPair(event, payout, "payouts_pending", "merchant_receivable", payout.amount)
        : []
    }
    case "payout_created":
    case "payout_attempt_recorded":
      return []
    default: {
      const unreachable: never = event
      return unreachable
    }
  }
}
