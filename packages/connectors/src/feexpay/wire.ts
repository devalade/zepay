import { Schema } from "effect"

const Amount = Schema.Union([Schema.String, Schema.Number])

export const FeexpayPayment = Schema.Struct({
  reference: Schema.optionalKey(Schema.String),
  status: Schema.String,
  message: Schema.optionalKey(Schema.NullOr(Schema.String)),
  reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  amount: Schema.optionalKey(Schema.NullOr(Amount)),
  currency: Schema.optionalKey(Schema.NullOr(Schema.String)),
  payment_url: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type FeexpayPayment = typeof FeexpayPayment.Type

export const FeexpayCardPayment = Schema.Struct({
  reference: Schema.optionalKey(Schema.String),
  payment_url: Schema.String,
  expires_at: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type FeexpayCardPayment = typeof FeexpayCardPayment.Type

export const FeexpayWebhookBody = Schema.Struct({
  reference: Schema.String,
  status: Schema.optionalKey(Schema.NullOr(Schema.String)),
  amount: Schema.optionalKey(Schema.NullOr(Amount)),
  currency: Schema.optionalKey(Schema.NullOr(Schema.String)),
  reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  callback_info: Schema.optionalKey(Schema.Unknown)
})

export type FeexpayWebhookBody = typeof FeexpayWebhookBody.Type

/** One row of `POST /api/transactions/history`. `reseau` is the channel. */
export const FeexpayHistoryRow = Schema.Struct({
  reference: Schema.String,
  type: Schema.String,
  status: Schema.String,
  amount: Schema.optionalKey(Schema.NullOr(Amount)),
  reseau: Schema.optionalKey(Schema.NullOr(Schema.String)),
  phone_number: Schema.optionalKey(Schema.NullOr(Schema.String)),
  financial_transaction_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  custom_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  callback_info: Schema.optionalKey(Schema.NullOr(Schema.String)),
  reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  date: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type FeexpayHistoryRow = typeof FeexpayHistoryRow.Type

export const FeexpayHistory = Schema.Struct({
  success: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  total: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  data: Schema.Array(FeexpayHistoryRow)
})

export type FeexpayHistory = typeof FeexpayHistory.Type
