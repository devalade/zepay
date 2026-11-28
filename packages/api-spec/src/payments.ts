import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import {
  CaptureMode,
  ConnectorAccountId,
  Money,
  PaymentId,
  PaymentIntent,
  PaymentMethod,
  PaymentState,
  Timestamp
} from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { paymentMutationErrors, paymentReadErrors, writeErrors } from "./errors.ts"
import { IdempotentHeaders, cursorFields, pageOf } from "./wire.ts"

export const PaymentCreateRequest = Schema.Struct({
  amount: Money,
  captureMode: Schema.optionalKey(CaptureMode),
  paymentMethod: Schema.optionalKey(PaymentMethod),
  confirm: Schema.optionalKey(Schema.Boolean),
  description: Schema.optionalKey(Schema.String),
  metadata: Schema.optionalKey(Schema.Record(Schema.String, Schema.String))
})

export type PaymentCreateRequest = typeof PaymentCreateRequest.Type

export const PaymentCaptureRequest = Schema.Struct({
  amount: Schema.optionalKey(Money)
})

export type PaymentCaptureRequest = typeof PaymentCaptureRequest.Type

export const PaymentCancelRequest = Schema.Struct({
  reason: Schema.optionalKey(Schema.String)
})

export type PaymentCancelRequest = typeof PaymentCancelRequest.Type

export const PaymentListQuery = Schema.Struct({
  ...cursorFields,
  state: Schema.optionalKey(PaymentState),
  connectorAccountId: Schema.optionalKey(ConnectorAccountId),
  createdAfter: Schema.optionalKey(Timestamp),
  createdBefore: Schema.optionalKey(Timestamp)
})

export type PaymentListQuery = typeof PaymentListQuery.Type

export const PaymentPage = pageOf(PaymentIntent)

export type PaymentPage = typeof PaymentPage.Type

export const PaymentParams = Schema.Struct({ id: PaymentId })

export const PaymentsGroup = HttpApiGroup.make("payments")
  .add(
    HttpApiEndpoint.post("create", "/payments", {
      headers: IdempotentHeaders,
      payload: PaymentCreateRequest.pipe(HttpApiSchema.asJson()),
      success: PaymentIntent.pipe(HttpApiSchema.status(201)),
      error: paymentMutationErrors
    }),
    HttpApiEndpoint.get("get", "/payments/:id", {
      params: PaymentParams,
      success: PaymentIntent,
      error: paymentReadErrors
    }),
    HttpApiEndpoint.get("list", "/payments", {
      query: PaymentListQuery,
      success: PaymentPage,
      error: writeErrors
    }),
    HttpApiEndpoint.post("confirm", "/payments/:id/confirm", {
      params: PaymentParams,
      headers: IdempotentHeaders,
      success: PaymentIntent,
      error: paymentMutationErrors
    }),
    HttpApiEndpoint.post("capture", "/payments/:id/capture", {
      params: PaymentParams,
      headers: IdempotentHeaders,
      payload: PaymentCaptureRequest.pipe(HttpApiSchema.asJson()),
      success: PaymentIntent,
      error: paymentMutationErrors
    }),
    HttpApiEndpoint.post("cancel", "/payments/:id/cancel", {
      params: PaymentParams,
      headers: IdempotentHeaders,
      payload: PaymentCancelRequest.pipe(HttpApiSchema.asJson()),
      success: PaymentIntent,
      error: paymentMutationErrors
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
