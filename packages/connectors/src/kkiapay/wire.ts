import { Schema } from "effect"

const Amount = Schema.Union([Schema.String, Schema.Number])

/** `POST /api/v1/payments/request` on HTTP 200, or the `{ status, reason }` of a refusal. */
export const KkiapayPaymentAnswer = Schema.Struct({
  status: Schema.optionalKey(Schema.NullOr(Schema.String)),
  reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  message: Schema.optionalKey(Schema.NullOr(Schema.String)),
  transactionId: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type KkiapayPaymentAnswer = typeof KkiapayPaymentAnswer.Type

/** What `POST /api/v1/transactions/status` says, whatever the callback body claimed. */
export const KkiapayTransaction = Schema.Struct({
  status: Schema.String,
  amount: Schema.optionalKey(Schema.NullOr(Amount)),
  fees: Schema.optionalKey(Schema.NullOr(Amount)),
  transactionId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  partnerId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  failureCode: Schema.optionalKey(Schema.NullOr(Schema.String)),
  failureMessage: Schema.optionalKey(Schema.NullOr(Schema.String)),
  reason: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type KkiapayTransaction = typeof KkiapayTransaction.Type

export const KkiapayRevertAnswer = Schema.Struct({
  status: Schema.optionalKey(Schema.NullOr(Schema.String)),
  reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  message: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type KkiapayRevertAnswer = typeof KkiapayRevertAnswer.Type

export const KkiapayWebhookBody = Schema.Struct({
  transactionId: Schema.String,
  partnerId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  amount: Schema.optionalKey(Schema.NullOr(Amount)),
  event: Schema.optionalKey(Schema.NullOr(Schema.String)),
  isPaymentSucces: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  failureCode: Schema.optionalKey(Schema.NullOr(Schema.String)),
  failureMessage: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type KkiapayWebhookBody = typeof KkiapayWebhookBody.Type
