import { Schema } from "effect"
import { CurrencyCode } from "@zepay/domain"

/**
 * Adyen takes the amount in minor units, which is exactly `Money.amount`. The
 * value is a JSON number here, so `Schema.Int` bounds it to a safe integer.
 */
export const AdyenAmount = Schema.Struct({
  currency: CurrencyCode,
  value: Schema.Int
})

export type AdyenAmount = typeof AdyenAmount.Type

export const AdyenPaymentMethod = Schema.Struct({
  type: Schema.String,
  storedPaymentMethodId: Schema.optionalKey(Schema.String)
})

export type AdyenPaymentMethod = typeof AdyenPaymentMethod.Type

export const AdyenPaymentRequest = Schema.Struct({
  amount: AdyenAmount,
  reference: Schema.String,
  merchantAccount: Schema.String,
  paymentMethod: AdyenPaymentMethod,
  captureDelayHours: Schema.optionalKey(Schema.Int),
  returnUrl: Schema.optionalKey(Schema.String),
  countryCode: Schema.optionalKey(Schema.String),
  metadata: Schema.optionalKey(Schema.Record(Schema.String, Schema.String))
})

export type AdyenPaymentRequest = typeof AdyenPaymentRequest.Type

export const AdyenAction = Schema.Struct({
  type: Schema.String,
  url: Schema.optionalKey(Schema.String),
  method: Schema.optionalKey(Schema.String)
})

export type AdyenAction = typeof AdyenAction.Type

export const AdyenPaymentResponse = Schema.Struct({
  pspReference: Schema.String,
  resultCode: Schema.String,
  refusalReason: Schema.optionalKey(Schema.String),
  refusalReasonCode: Schema.optionalKey(Schema.Int),
  merchantReference: Schema.optionalKey(Schema.String),
  action: Schema.optionalKey(AdyenAction)
})

export type AdyenPaymentResponse = typeof AdyenPaymentResponse.Type

export const AdyenCaptureRequest = Schema.Struct({
  amount: AdyenAmount,
  merchantAccount: Schema.String,
  reference: Schema.String
})

export type AdyenCaptureRequest = typeof AdyenCaptureRequest.Type

export const AdyenCancelRequest = Schema.Struct({
  merchantAccount: Schema.String,
  reference: Schema.String
})

export type AdyenCancelRequest = typeof AdyenCancelRequest.Type

export const AdyenRefundRequest = Schema.Struct({
  amount: AdyenAmount,
  merchantAccount: Schema.String,
  reference: Schema.String
})

export type AdyenRefundRequest = typeof AdyenRefundRequest.Type

export const AdyenModificationResponse = Schema.Struct({
  pspReference: Schema.String,
  status: Schema.String,
  paymentPspReference: Schema.optionalKey(Schema.String),
  amount: Schema.optionalKey(AdyenAmount),
  reference: Schema.optionalKey(Schema.String)
})

export type AdyenModificationResponse = typeof AdyenModificationResponse.Type

export const AdyenServiceError = Schema.Struct({
  status: Schema.optionalKey(Schema.Int),
  errorCode: Schema.optionalKey(Schema.String),
  errorType: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String)
})

export type AdyenServiceError = typeof AdyenServiceError.Type
