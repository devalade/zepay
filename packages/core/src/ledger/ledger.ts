import { EventId, MerchantId, Money, PaymentId, isZero, subtract } from "@zepay/domain"
import type { PaymentEvent } from "@zepay/domain"
import { Option, Schema } from "effect"
import type { Payment } from "../payment/state.ts"

export const ledgerAccounts = [
  "merchant_receivable",
  "authorized",
  "captured",
  "refunded",
  "fees"
] as const

export const LedgerAccount = Schema.Literals(ledgerAccounts)

export type LedgerAccount = typeof LedgerAccount.Type

export const ledgerDirections = ["debit", "credit"] as const

export const LedgerDirection = Schema.Literals(ledgerDirections)

export type LedgerDirection = typeof LedgerDirection.Type

export const LedgerEntry = Schema.Struct({
  eventId: EventId,
  intentId: PaymentId,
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
    case "payment_created":
    case "payment_method_attached":
    case "payment_confirmed":
    case "action_required":
    case "action_completed":
    case "payment_failed":
      return []
    default: {
      const unreachable: never = event
      return unreachable
    }
  }
}
