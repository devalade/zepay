import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { CheckoutSessionId, PaymentId, PaymentIntent, PaymentMethod, Timestamp } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import {
  IdempotencyConflictError,
  InternalError,
  PaymentNotFoundError,
  RateLimitedError,
  UnauthorizedError,
  ValidationFailedError,
  paymentMutationErrors,
  requestErrors
} from "./errors.ts"
import { IdempotentHeaders } from "./wire.ts"

export const CheckoutSession = Schema.Struct({
  id: CheckoutSessionId,
  paymentId: PaymentId,
  checkoutUrl: Schema.String,
  createdAt: Timestamp,
  expiresAt: Timestamp
})

export type CheckoutSession = typeof CheckoutSession.Type

export const CheckoutSessionView = Schema.Struct({
  session: CheckoutSession,
  payment: PaymentIntent
})

export type CheckoutSessionView = typeof CheckoutSessionView.Type

export const CheckoutSessionCreateRequest = Schema.Struct({
  paymentId: PaymentId
})

export type CheckoutSessionCreateRequest = typeof CheckoutSessionCreateRequest.Type

// The customer's method: a card token minted with the publishable key, or a
// mobile money number. Omitted when the payment already carries its method.
export const CheckoutSessionConfirmRequest = Schema.Struct({
  paymentMethod: Schema.optionalKey(PaymentMethod)
})

export type CheckoutSessionConfirmRequest = typeof CheckoutSessionConfirmRequest.Type

export const CheckoutSessionParams = Schema.Struct({ id: CheckoutSessionId })

/**
 * A merchant mints a session with its secret key and sends the customer to
 * `checkoutUrl`. That page holds the session id and a publishable key, never a
 * secret key: it reads the single payment, tokenizes the card with the
 * publishable key, and confirms through the session.
 */
export const CheckoutSessionsGroup = HttpApiGroup.make("checkoutSessions")
  .add(
    HttpApiEndpoint.post("create", "/checkout_sessions", {
      headers: IdempotentHeaders,
      payload: CheckoutSessionCreateRequest.pipe(HttpApiSchema.asJson()),
      success: CheckoutSessionView.pipe(HttpApiSchema.status(201)),
      error: [ValidationFailedError, PaymentNotFoundError, IdempotencyConflictError, ...requestErrors]
    }).middleware(MerchantAuth),
    HttpApiEndpoint.get("get", "/checkout_sessions/:id", {
      params: CheckoutSessionParams,
      success: CheckoutSessionView,
      error: [UnauthorizedError, RateLimitedError, InternalError]
    }),
    HttpApiEndpoint.post("confirm", "/checkout_sessions/:id/confirm", {
      params: CheckoutSessionParams,
      headers: IdempotentHeaders,
      payload: CheckoutSessionConfirmRequest.pipe(HttpApiSchema.asJson()),
      success: PaymentIntent,
      error: paymentMutationErrors
    })
  )
  .prefix("/v1")
