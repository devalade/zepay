import { Schema } from "effect"
import { Timestamp } from "@zepay/domain"

/**
 * Paystack ids are integers in JSON and strings wherever a query echoes them
 * back. Both decode to a string so nothing downstream has to know which form
 * arrived.
 */
export const PaystackId = Schema.Union([Schema.Int, Schema.String])

const nullableText = Schema.optional(Schema.NullOr(Schema.String))
const nullableAmount = Schema.optional(Schema.NullOr(Schema.Union([Schema.Int, Schema.NumberFromString])))
const nullableTimestamp = Schema.optional(Schema.NullOr(Timestamp))

export const ChargeData = Schema.Struct({
  reference: Schema.String,
  status: Schema.String,
  amount: Schema.optional(Schema.Int),
  fees: Schema.optional(Schema.Int),
  currency: Schema.optional(Schema.String),
  display_text: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  gateway_response: Schema.optional(Schema.String),
  gateway_response_code: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String)
})

export const ChargeResponse = Schema.Struct({
  status: Schema.Boolean,
  message: Schema.optional(Schema.String),
  data: Schema.optional(ChargeData)
})

export const VerifyData = Schema.Struct({
  reference: Schema.String,
  status: Schema.String,
  amount: Schema.optional(Schema.Int),
  fees: Schema.optional(Schema.Int),
  currency: Schema.optional(Schema.String),
  display_text: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  gateway_response: Schema.optional(Schema.String),
  gateway_response_code: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String)
})

export const VerifyResponse = Schema.Struct({
  status: Schema.Boolean,
  message: Schema.optional(Schema.String),
  data: Schema.optional(VerifyData)
})

export const RefundData = Schema.Struct({
  id: PaystackId,
  status: Schema.String,
  amount: Schema.Int,
  currency: Schema.String,
  reference: Schema.optional(Schema.String),
  transaction: Schema.optional(Schema.Struct({ reference: Schema.optional(Schema.String) }))
})

export const RefundResponse = Schema.Struct({
  status: Schema.Boolean,
  message: Schema.optional(Schema.String),
  data: Schema.optional(RefundData)
})

export const RefundListResponse = Schema.Struct({
  status: Schema.Boolean,
  message: Schema.optional(Schema.String),
  data: Schema.optional(Schema.Array(RefundData))
})

/** The 4xx and 5xx body. `data` is absent on most API errors and carries the decline wording on a rejected charge. */
export const ErrorResponse = Schema.Struct({
  status: Schema.optional(Schema.Boolean),
  message: Schema.optional(Schema.String),
  data: Schema.optional(
    Schema.Struct({
      gateway_response: Schema.optional(Schema.String),
      gateway_response_code: Schema.optional(Schema.String)
    })
  )
})

export const WebhookEnvelope = Schema.Struct({
  event: Schema.String,
  data: Schema.Unknown
})

export const PaymentEventData = Schema.Struct({
  id: Schema.optional(Schema.NullOr(PaystackId)),
  reference: Schema.String,
  status: Schema.String,
  amount: nullableAmount,
  currency: nullableText,
  gateway_response: nullableText,
  gateway_response_code: nullableText,
  message: nullableText,
  display_text: nullableText,
  paid_at: nullableTimestamp,
  created_at: nullableTimestamp,
  updated_at: nullableTimestamp
})

export const RefundEventData = Schema.Struct({
  id: Schema.optional(Schema.NullOr(PaystackId)),
  status: nullableText,
  amount: nullableAmount,
  currency: nullableText,
  refund_reference: nullableText,
  transaction_reference: nullableText,
  transaction: Schema.optional(Schema.NullOr(Schema.Struct({ reference: nullableText })))
})

/** The dispute of Paystack's published API schema, which its webhooks carry. */
export const DisputeEventData = Schema.Struct({
  id: PaystackId,
  status: nullableText,
  resolution: nullableText,
  category: nullableText,
  transaction: Schema.Struct({ reference: Schema.String }),
  created_at: nullableTimestamp,
  createdAt: nullableTimestamp
})

export type ChargeData = typeof ChargeData.Type
export type VerifyData = typeof VerifyData.Type
export type RefundData = typeof RefundData.Type
export type ErrorResponse = typeof ErrorResponse.Type
export type PaymentEventData = typeof PaymentEventData.Type
export type RefundEventData = typeof RefundEventData.Type
