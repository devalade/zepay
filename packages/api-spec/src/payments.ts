import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import {
  CaptureMode,
  ConnectorAccountId,
  CurrencyCode,
  Money,
  mobileMoneyProviders,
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
  // A payment the merchant may charge without the shopper. Recovery applies to
  // it, so it needs a saved card or a subscription renewal.
  offSession: Schema.optionalKey(Schema.Boolean),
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

export const PaymentFraudRequest = Schema.Struct({
  fraud: Schema.Boolean,
  /** Also refuse the next payments with this card, phone or email. */
  block: Schema.optionalKey(Schema.Boolean)
})

export type PaymentFraudRequest = typeof PaymentFraudRequest.Type

// One tab of the console's status strip. A decline and a provider failure are
// both `failed` payments, but CONTEXT.md keeps them apart for the merchant.
export const paymentStatusGroups = [
  "succeeded",
  "declined",
  "failed",
  "recovering",
  "in_review",
  "needs_action",
  "canceled",
  "refunded",
  // Who has to act next. These overlap the outcome groups above.
  "needs_you",
  "waiting"
] as const

export const PaymentStatusGroup = Schema.Literals(paymentStatusGroups)

export type PaymentStatusGroup = typeof PaymentStatusGroup.Type

// How the shopper paid: the network for mobile money, else the method's kind.
export const PaymentMethodFilter = Schema.Literals([
  ...mobileMoneyProviders,
  "card",
  "bank_transfer",
  "wallet_redirect"
])

export type PaymentMethodFilter = typeof PaymentMethodFilter.Type

export const PaymentListQuery = Schema.Struct({
  ...cursorFields,
  q: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(PaymentState),
  group: Schema.optionalKey(PaymentStatusGroup),
  currency: Schema.optionalKey(CurrencyCode),
  connectorAccountId: Schema.optionalKey(ConnectorAccountId),
  method: Schema.optionalKey(PaymentMethodFilter),
  createdAfter: Schema.optionalKey(Timestamp),
  createdBefore: Schema.optionalKey(Timestamp)
})

export type PaymentListQuery = typeof PaymentListQuery.Type

export const PaymentCountsQuery = Schema.Struct({
  q: Schema.optionalKey(Schema.String),
  currency: Schema.optionalKey(CurrencyCode),
  connectorAccountId: Schema.optionalKey(ConnectorAccountId),
  method: Schema.optionalKey(PaymentMethodFilter),
  createdAfter: Schema.optionalKey(Timestamp),
  createdBefore: Schema.optionalKey(Timestamp)
})

export type PaymentCountsQuery = typeof PaymentCountsQuery.Type

export const PaymentCounts = Schema.Struct({
  all: Schema.Int,
  succeeded: Schema.Int,
  declined: Schema.Int,
  failed: Schema.Int,
  recovering: Schema.Int,
  inReview: Schema.Int,
  needsAction: Schema.Int,
  canceled: Schema.Int,
  refunded: Schema.Int,
  needsYou: Schema.Int,
  waiting: Schema.Int
})

export type PaymentCounts = typeof PaymentCounts.Type

// A payment as list and get answer it. `refunded` is the sum of its succeeded
// refunds, absent when nothing was refunded.
export const PaymentView = Schema.Struct({
  ...PaymentIntent.fields,
  refunded: Schema.optionalKey(Money),
  /** The seller marked it as fraud. */
  markedFraud: Schema.optionalKey(Schema.Literal(true)),
  /** The shopper asked their bank for the money back. Absent when the seller won. */
  dispute: Schema.optionalKey(Schema.Literals(["open", "lost"]))
})

export type PaymentView = typeof PaymentView.Type

export const PaymentPage = pageOf(PaymentView)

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
      success: PaymentView,
      error: paymentReadErrors
    }),
    HttpApiEndpoint.get("list", "/payments", {
      query: PaymentListQuery,
      success: PaymentPage,
      error: writeErrors
    }),
    HttpApiEndpoint.get("counts", "/payments/counts", {
      query: PaymentCountsQuery,
      success: PaymentCounts,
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
    }),
    HttpApiEndpoint.put("markFraud", "/payments/:id/fraud", {
      params: PaymentParams,
      headers: IdempotentHeaders,
      payload: PaymentFraudRequest.pipe(HttpApiSchema.asJson()),
      success: PaymentView,
      error: paymentMutationErrors
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
