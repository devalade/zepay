import { Schema } from "effect"

const Amount = Schema.Union([Schema.String, Schema.Number])

export const PayplusAnswer = Schema.Struct({
  response_code: Schema.String,
  token: Schema.optionalKey(Schema.NullOr(Schema.String)),
  response_text: Schema.optionalKey(Schema.NullOr(Schema.String)),
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  customdata: Schema.optionalKey(Schema.Unknown)
})

export type PayplusAnswer = typeof PayplusAnswer.Type

export const PayplusConfirm = Schema.Struct({
  response_code: Schema.String,
  token: Schema.optionalKey(Schema.NullOr(Schema.String)),
  response_text: Schema.optionalKey(Schema.NullOr(Schema.String)),
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  montant: Schema.optionalKey(Schema.NullOr(Amount)),
  amount: Schema.optionalKey(Schema.NullOr(Amount)),
  devise: Schema.optionalKey(Schema.NullOr(Schema.String)),
  currency: Schema.optionalKey(Schema.NullOr(Schema.String)),
  customdata: Schema.optionalKey(Schema.Unknown)
})

export type PayplusConfirm = typeof PayplusConfirm.Type

export const PayplusWebhookJson = Schema.Struct({
  token: Schema.optionalKey(Schema.NullOr(Schema.String)),
  invoiceToken: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type PayplusWebhookJson = typeof PayplusWebhookJson.Type
