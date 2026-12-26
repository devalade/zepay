import { Schema } from "effect"
import { CurrencyCode, Timestamp } from "@zepay/domain"

export const CkoLink = Schema.Struct({
  href: Schema.String
})

export const CkoLinks = Schema.Struct({
  redirect: Schema.optionalKey(CkoLink),
  payment: Schema.optionalKey(CkoLink)
})

export const CkoBalances = Schema.Struct({
  total_authorized: Schema.optionalKey(Schema.Int),
  total_captured: Schema.optionalKey(Schema.Int),
  total_refunded: Schema.optionalKey(Schema.Int),
  available_to_capture: Schema.optionalKey(Schema.Int)
})

export const CkoPayment = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  amount: Schema.optionalKey(Schema.Int),
  currency: Schema.optionalKey(CurrencyCode),
  reference: Schema.optionalKey(Schema.String),
  response_code: Schema.optionalKey(Schema.String),
  response_summary: Schema.optionalKey(Schema.String),
  balances: Schema.optionalKey(CkoBalances),
  _links: Schema.optionalKey(CkoLinks)
})

export type CkoPayment = typeof CkoPayment.Type

export const CkoActionAccepted = Schema.Struct({
  action_id: Schema.optionalKey(Schema.String),
  reference: Schema.optionalKey(Schema.String),
  _links: Schema.optionalKey(CkoLinks)
})

export type CkoActionAccepted = typeof CkoActionAccepted.Type

export const CkoPaymentAction = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  amount: Schema.optionalKey(Schema.Int),
  approved: Schema.optionalKey(Schema.Boolean),
  response_code: Schema.optionalKey(Schema.String),
  response_summary: Schema.optionalKey(Schema.String),
  processed_on: Schema.optionalKey(Schema.String)
})

export type CkoPaymentAction = typeof CkoPaymentAction.Type

export const CkoPaymentActions = Schema.Array(CkoPaymentAction)

export const CkoApiError = Schema.Struct({
  request_id: Schema.optionalKey(Schema.String),
  error_type: Schema.optionalKey(Schema.String),
  error_codes: Schema.optionalKey(Schema.Array(Schema.String))
})

export type CkoApiError = typeof CkoApiError.Type

export const CkoWebhookData = Schema.Struct({
  id: Schema.String,
  action_id: Schema.optionalKey(Schema.String),
  amount: Schema.optionalKey(Schema.Int),
  currency: Schema.optionalKey(CurrencyCode),
  status: Schema.optionalKey(Schema.String),
  response_code: Schema.optionalKey(Schema.String),
  response_summary: Schema.optionalKey(Schema.String),
  balances: Schema.optionalKey(CkoBalances)
})

export type CkoWebhookData = typeof CkoWebhookData.Type

export const CkoWebhook = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  created_on: Timestamp,
  data: CkoWebhookData
})

export type CkoWebhook = typeof CkoWebhook.Type

export const CkoDisputeWebhook = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  created_on: Timestamp,
  data: Schema.Struct({ payment_id: Schema.String, category: Schema.optionalKey(Schema.String) })
})
