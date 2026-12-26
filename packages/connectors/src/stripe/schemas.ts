import { Schema } from "effect"

/**
 * PaymentIntent statuses Stripe documents today. Closed on purpose: an unknown
 * status fails decoding, which surfaces as `ConnectorUnexpectedResponse`
 * instead of a silently invented state.
 */
export const stripePaymentIntentStatuses = [
  "requires_payment_method",
  "requires_confirmation",
  "requires_action",
  "processing",
  "requires_capture",
  "succeeded",
  "canceled"
] as const

export const StripePaymentIntentStatus = Schema.Literals(stripePaymentIntentStatuses)

export type StripePaymentIntentStatus = typeof StripePaymentIntentStatus.Type

export const stripeRefundStatuses = ["pending", "requires_action", "succeeded", "failed", "canceled"] as const

export const StripeRefundStatus = Schema.Literals(stripeRefundStatuses)

export type StripeRefundStatus = typeof StripeRefundStatus.Type

/**
 * The error object Stripe returns under `error`, and reuses verbatim under
 * `last_payment_error`. `decline_code` is the issuer's reason; `code` is
 * Stripe's own classification.
 */
export const StripeErrorObject = Schema.Struct({
  type: Schema.String,
  code: Schema.optionalKey(Schema.NullOr(Schema.String)),
  decline_code: Schema.optionalKey(Schema.NullOr(Schema.String)),
  message: Schema.optionalKey(Schema.NullOr(Schema.String)),
  param: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type StripeErrorObject = typeof StripeErrorObject.Type

export const StripeErrorEnvelope = Schema.Struct({
  error: StripeErrorObject
})

export type StripeErrorEnvelope = typeof StripeErrorEnvelope.Type

export const StripeRedirectToUrl = Schema.Struct({
  url: Schema.String,
  return_url: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type StripeRedirectToUrl = typeof StripeRedirectToUrl.Type

export const StripeNextAction = Schema.Struct({
  type: Schema.String,
  redirect_to_url: Schema.optionalKey(Schema.NullOr(StripeRedirectToUrl))
})

export type StripeNextAction = typeof StripeNextAction.Type

export const StripeBalanceTransaction = Schema.Union([
  Schema.String,
  Schema.Struct({
    id: Schema.optionalKey(Schema.String),
    fee: Schema.Int
  })
])

export type StripeBalanceTransaction = typeof StripeBalanceTransaction.Type

export const StripePaymentIntent = Schema.Struct({
  id: Schema.String,
  status: StripePaymentIntentStatus,
  amount: Schema.Int,
  amount_capturable: Schema.Int,
  amount_received: Schema.Int,
  currency: Schema.String,
  capture_method: Schema.optionalKey(Schema.String),
  balance_transaction: Schema.optionalKey(Schema.NullOr(StripeBalanceTransaction)),
  next_action: Schema.optionalKey(Schema.NullOr(StripeNextAction)),
  last_payment_error: Schema.optionalKey(Schema.NullOr(StripeErrorObject))
})

export type StripePaymentIntent = typeof StripePaymentIntent.Type

export const StripeRefund = Schema.Struct({
  id: Schema.String,
  status: Schema.NullOr(StripeRefundStatus),
  amount: Schema.Int,
  currency: Schema.String,
  payment_intent: Schema.optionalKey(Schema.NullOr(Schema.String)),
  failure_reason: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type StripeRefund = typeof StripeRefund.Type

/**
 * A delivered event keeps `data.object` unknown until the event type says
 * which object it is, so a refund body is never decoded as a PaymentIntent.
 */
export const StripeEventEnvelope = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  created: Schema.Int,
  data: Schema.Struct({
    object: Schema.Unknown
  })
})

export type StripeEventEnvelope = typeof StripeEventEnvelope.Type

export const StripeDispute = Schema.Struct({
  id: Schema.String,
  payment_intent: Schema.optionalKey(Schema.NullOr(Schema.String)),
  reason: Schema.String,
  status: Schema.String
})
