import { ConnectorDeclined, makeMoney } from "@zepay/domain"
import type { CurrencyCode, Money, RefundState } from "@zepay/domain"
import type { CkoPayment, CkoPaymentAction, CkoWebhookData } from "./schemas.ts"
import type { ConnectorSyncStatus, RefundSyncStatus } from "../protocol.ts"
import { declineCodeFor } from "./declines.ts"

export const declineDetails = (
  responseCode: string | undefined,
  responseSummary: string | undefined
) => ({
  declineCode: declineCodeFor(responseCode ?? ""),
  rawCode: responseCode ?? "",
  rawMessage: responseSummary ?? ""
})

const moneyOf = (amount: number | undefined, currency: CkoPayment["currency"]): Money | null =>
  amount === undefined || currency === undefined ? null : makeMoney(BigInt(amount), currency)

const redirectUrl = (payment: CkoPayment): string | undefined => payment._links?.redirect?.href

/**
 * A payment response is a status plus amounts in minor units. Checkout.com keeps
 * a partially captured payment at `Authorized` and reports the split through
 * `balances`, so that split is what separates partially captured from merely
 * authorized.
 */
export const paymentStatusOf = (payment: CkoPayment): ConnectorSyncStatus | null => {
  switch (payment.status) {
    case "Authorized": {
      const authorized = payment.balances?.total_authorized ?? payment.amount
      const captured = payment.balances?.total_captured
      if (authorized === undefined || payment.currency === undefined) {
        return null
      }
      const authorizedAmount = makeMoney(BigInt(authorized), payment.currency)
      if (captured !== undefined && captured > 0 && captured < authorized) {
        return {
          _tag: "partially_captured",
          authorizedAmount,
          capturedAmount: makeMoney(BigInt(captured), payment.currency),
          rawStatus: payment.status
        }
      }
      return { _tag: "authorized", amount: authorizedAmount, rawStatus: payment.status }
    }
    case "Captured": {
      const captured = payment.balances?.total_captured ?? payment.amount
      const amount = moneyOf(captured, payment.currency)
      return amount === null ? null : { _tag: "captured", amount, rawStatus: payment.status }
    }
    case "Paid": {
      const amount = moneyOf(payment.balances?.total_captured ?? payment.amount, payment.currency)
      return amount === null ? null : { _tag: "captured", amount, rawStatus: payment.status }
    }
    case "Pending": {
      const url = redirectUrl(payment)
      return url === undefined
        ? { _tag: "pending", rawStatus: payment.status }
        : { _tag: "requires_action", nextAction: { _tag: "redirect_to_url", url }, rawStatus: payment.status }
    }
    case "Card Verified":
      return payment.currency === undefined
        ? null
        : { _tag: "authorized", amount: makeMoney(0n, payment.currency), rawStatus: payment.status }
    case "Voided":
    case "Canceled":
      return { _tag: "canceled", rawStatus: payment.status }
    case "Declined":
      return { _tag: "declined", ...declineDetails(payment.response_code, payment.response_summary) }
    default:
      return null
  }
}

/**
 * Webhook payloads carry the event name instead of a current status, so the
 * status is the event's meaning. Events outside the six the adapter can express
 * return `null` and the caller rejects them.
 */
export const webhookPaymentStatusOf = (type: string, data: CkoWebhookData): ConnectorSyncStatus | null => {
  switch (type) {
    case "payment_approved": {
      const amount = moneyOf(data.amount, data.currency)
      return amount === null ? null : { _tag: "authorized", amount, rawStatus: type }
    }
    case "payment_captured": {
      const amount = moneyOf(data.balances?.total_captured ?? data.amount, data.currency)
      return amount === null ? null : { _tag: "captured", amount, rawStatus: type }
    }
    case "payment_pending":
    case "payment_capture_pending":
      return { _tag: "pending", rawStatus: type }
    case "payment_declined":
      return { _tag: "declined", ...declineDetails(data.response_code, data.response_summary) }
    case "payment_voided":
    case "payment_canceled":
      return { _tag: "canceled", rawStatus: type }
    default:
      return null
  }
}

export const refundWebhookStatusOf = (type: string): RefundState | null => {
  switch (type) {
    case "payment_refunded":
      return "succeeded"
    case "payment_refund_pending":
      return "pending"
    case "payment_refund_declined":
      return "failed"
    default:
      return null
  }
}

/**
 * A refund has no status of its own at Checkout.com. The payment action it
 * produced carries `approved` and the response code, and the amount lives on
 * that action while the currency lives on the payment.
 */
export const refundStatusOf = (
  action: CkoPaymentAction,
  currency: CurrencyCode | undefined
): RefundSyncStatus | null => {
  const rawStatus = action.response_summary ?? action.response_code ?? "Unknown"
  if (action.approved === undefined) {
    return { _tag: "pending", rawStatus }
  }
  if (!action.approved) {
    return {
      _tag: "failed",
      error: new ConnectorDeclined(declineDetails(action.response_code, action.response_summary)),
      rawStatus
    }
  }
  const amount = moneyOf(action.amount, currency)
  return amount === null ? null : { _tag: "succeeded", amount, rawStatus }
}
