import { Option } from "effect"
import { ConnectorDeclined, currencyCodes, makeMoney } from "@zepay/domain"
import type { CurrencyCode, Money, NextAction } from "@zepay/domain"
import type { ConnectorSyncStatus, RefundSyncStatus } from "../protocol.ts"
import type { RefundState } from "@zepay/domain"
import { declineCodeOf } from "./declines.ts"
import type { StripeErrorObject, StripePaymentIntent, StripeRefund } from "./schemas.ts"

const currencyByLowercase: Readonly<Record<string, CurrencyCode>> = Object.fromEntries(
  currencyCodes.map((code) => [code.toLowerCase(), code])
)

/**
 * Stripe writes currencies lowercase; the domain owns the uppercase table.
 * An unlisted code is the caller's cue to report an unexpected response.
 */
export const currencyOfStripe = (lowercase: string): CurrencyCode | undefined => currencyByLowercase[lowercase]

export const moneyOf = (minor: number, currency: CurrencyCode): Money => makeMoney(BigInt(minor), currency)

/**
 * Stripe reports its fee only when the intent is read with
 * `expand[]=balance_transaction`, and its schema allows either the expanded
 * object or the bare id.
 */
export const feeOf = (intent: StripePaymentIntent): Option.Option<Money> => {
  const transaction = intent.balance_transaction
  if (transaction === undefined || transaction === null || typeof transaction === "string") {
    return Option.none()
  }
  const currency = currencyOfStripe(intent.currency)
  return currency === undefined ? Option.none() : Option.some(moneyOf(transaction.fee, currency))
}

const unreachable = (value: never): never => value

export const redirectOf = (intent: StripePaymentIntent): Option.Option<NextAction> => {
  const next = intent.next_action
  if (next === undefined || next === null) {
    return Option.none()
  }
  const redirect = next.redirect_to_url
  if (redirect === undefined || redirect === null) {
    return Option.none()
  }
  const returnUrl = redirect.return_url
  return Option.some(
    returnUrl === undefined || returnUrl === null
      ? { _tag: "redirect_to_url", url: redirect.url }
      : { _tag: "redirect_to_url", url: redirect.url, returnUrl }
  )
}

/**
 * Reads the whole PaymentIntent, not one field: a partial capture is a
 * `succeeded` intent whose `amount_received` is below its `amount`.
 */
export const syncStatusOf = (intent: StripePaymentIntent, currency: CurrencyCode): ConnectorSyncStatus => {
  const authorized = moneyOf(intent.amount, currency)
  const captured = moneyOf(intent.amount_received, currency)
  switch (intent.status) {
    case "requires_capture":
      return { _tag: "authorized", amount: authorized, rawStatus: intent.status }
    case "succeeded":
      return intent.amount_received >= intent.amount
        ? { _tag: "captured", amount: captured, rawStatus: intent.status }
        : {
            _tag: "partially_captured",
            authorizedAmount: authorized,
            capturedAmount: captured,
            rawStatus: intent.status
          }
    case "canceled":
      return { _tag: "canceled", rawStatus: intent.status }
    case "requires_action": {
      const action = redirectOf(intent)
      return Option.isSome(action)
        ? { _tag: "requires_action", nextAction: action.value, rawStatus: intent.status }
        : { _tag: "pending", rawStatus: intent.status }
    }
    case "requires_payment_method":
    case "requires_confirmation":
    case "processing":
      return { _tag: "pending", rawStatus: intent.status }
    default:
      return unreachable(intent.status)
  }
}

export const declinedStatusOf = (error: StripeErrorObject): ConnectorSyncStatus => ({
  _tag: "declined",
  declineCode: declineCodeOf(error.decline_code ?? error.code),
  rawCode: error.decline_code ?? error.code ?? error.type,
  rawMessage: error.message ?? error.type
})

export const refundStateOf = (status: StripeRefund["status"]): RefundState => {
  switch (status) {
    case null:
      return "pending"
    case "pending":
    case "requires_action":
      return "pending"
    case "succeeded":
      return "succeeded"
    case "failed":
    case "canceled":
      return "failed"
    default:
      return unreachable(status)
  }
}

export const refundDeclinedOf = (refund: StripeRefund): ConnectorDeclined =>
  new ConnectorDeclined({
    declineCode: declineCodeOf(refund.failure_reason),
    rawCode: refund.failure_reason ?? refund.status ?? "unknown",
    rawMessage: `Stripe refund ${refund.status ?? "unknown"}`
  })

export const refundSyncStatusOf = (refund: StripeRefund, currency: CurrencyCode): RefundSyncStatus => {
  const amount = moneyOf(refund.amount, currency)
  switch (refund.status) {
    case null:
      return { _tag: "pending", rawStatus: "unknown" }
    case "succeeded":
      return { _tag: "succeeded", amount, rawStatus: refund.status }
    case "pending":
    case "requires_action":
      return { _tag: "pending", rawStatus: refund.status }
    case "failed":
    case "canceled":
      return {
        _tag: "failed",
        error: refundDeclinedOf(refund),
        rawStatus: refund.status
      }
    default:
      return unreachable(refund.status)
  }
}
