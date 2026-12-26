import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import {
  CheckoutSessionId,
  Money,
  PaymentId,
  PaymentIntent,
  PaymentMethod,
  PriceInterval,
  Timestamp
} from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import {
  CheckoutSessionExpiredError,
  CheckoutSessionNotFoundError,
  IdempotencyConflictError,
  InternalError,
  PaymentNotFoundError,
  RateLimitedError,
  ValidationFailedError,
  VaultTokenInvalidError,
  paymentMutationErrors,
  requestErrors
} from "./errors.ts"
import { TokenCreateRequest, TokenCreateResponse } from "./tokens.ts"
import { IdempotentHeaders } from "./wire.ts"

export const CheckoutSession = Schema.Struct({
  id: CheckoutSessionId,
  paymentId: PaymentId,
  checkoutUrl: Schema.String,
  createdAt: Timestamp,
  expiresAt: Timestamp
})

export type CheckoutSession = typeof CheckoutSession.Type

/**
 * What the page shows beside the payment form: who is being paid, for what, at
 * which price, and, once it is paid, when it renews and where to manage it.
 * Every field is derived from the payment and the seller's catalog when the
 * page is read, so an archived product still reads correctly.
 */
export const CheckoutSummary = Schema.Struct({
  sellerName: Schema.String,
  productName: Schema.String,
  imageUrl: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  /** Every picture the seller uploaded, cover first; absent when there is none. */
  images: Schema.optionalKey(Schema.Array(Schema.String)),
  interval: Schema.optionalKey(PriceInterval),
  receiptEmail: Schema.optionalKey(Schema.String),
  consentedToRecurring: Schema.Boolean,
  /** The seller's main-currency amount, set only when the shopper pays a converted one. */
  convertedFrom: Schema.optionalKey(Money),
  /** Display units per main-currency unit, set only with `convertedFrom`. */
  convertedRate: Schema.optionalKey(Schema.String),
  renewsAt: Schema.optionalKey(Timestamp),
  manageUrl: Schema.optionalKey(Schema.String),
  /** The merchant's address with `payment_id` added, when the checkout has one. */
  returnUrl: Schema.optionalKey(Schema.String)
})

export type CheckoutSummary = typeof CheckoutSummary.Type

export const CheckoutSessionView = Schema.Struct({
  session: CheckoutSession,
  payment: PaymentIntent,
  summary: CheckoutSummary
})

export type CheckoutSessionView = typeof CheckoutSessionView.Type

export const CheckoutSessionCreateRequest = Schema.Struct({
  paymentId: PaymentId
})

export type CheckoutSessionCreateRequest = typeof CheckoutSessionCreateRequest.Type

// The customer's method: a card token minted for this session, or a mobile
// money number. Omitted when the payment already carries its method.
export const CheckoutSessionConfirmRequest = Schema.Struct({
  paymentMethod: Schema.optionalKey(PaymentMethod)
})

export type CheckoutSessionConfirmRequest = typeof CheckoutSessionConfirmRequest.Type

export const CheckoutSessionParams = Schema.Struct({ id: CheckoutSessionId })

/**
 * A merchant mints a session with its secret key and sends the customer to
 * `checkoutUrl`. That page holds only the session id: it is the capability that
 * names one payment, so the page reads, tokenizes and confirms without a
 * merchant key or a publishable key.
 */
export const CheckoutSessionsGroup = HttpApiGroup.make("checkoutSessions")
  .add(
    HttpApiEndpoint.post("create", "/checkout_sessions", {
      headers: IdempotentHeaders,
      payload: CheckoutSessionCreateRequest.pipe(HttpApiSchema.asJson()),
      success: CheckoutSessionView.pipe(HttpApiSchema.status(201)),
      error: [ValidationFailedError, PaymentNotFoundError, IdempotencyConflictError, ...requestErrors]
    }).middleware(MerchantAuth)
  )
  .prefix("/v1")

export const publicCheckoutSessionErrors = [
  CheckoutSessionNotFoundError,
  CheckoutSessionExpiredError,
  ...paymentMutationErrors
]

export const publicCheckoutTokenErrors = [
  ValidationFailedError,
  VaultTokenInvalidError,
  CheckoutSessionNotFoundError,
  CheckoutSessionExpiredError,
  RateLimitedError,
  InternalError
]

/**
 * The hosted checkout's own surface. The session id names one payment, expires
 * after an hour, and carries no merchant credential. Rate limiting is per
 * session, so a stranger cannot use a guessed id to burn the merchant's API.
 */
export const PublicCheckoutSessionsGroup = HttpApiGroup.make("publicCheckoutSessions")
  .add(
    HttpApiEndpoint.get("get", "/public/checkout_sessions/:id", {
      params: CheckoutSessionParams,
      success: CheckoutSessionView,
      error: [CheckoutSessionNotFoundError, CheckoutSessionExpiredError, RateLimitedError, InternalError]
    }),
    HttpApiEndpoint.post("cardTokens", "/public/checkout_sessions/:id/card_tokens", {
      params: CheckoutSessionParams,
      headers: IdempotentHeaders,
      payload: TokenCreateRequest.pipe(HttpApiSchema.asJson()),
      success: TokenCreateResponse.pipe(HttpApiSchema.status(201)),
      error: publicCheckoutTokenErrors
    }),
    HttpApiEndpoint.post("confirm", "/public/checkout_sessions/:id/confirm", {
      params: CheckoutSessionParams,
      headers: IdempotentHeaders,
      payload: CheckoutSessionConfirmRequest.pipe(HttpApiSchema.asJson()),
      success: PaymentIntent,
      error: publicCheckoutSessionErrors
    })
  )
  .prefix("/v1")
