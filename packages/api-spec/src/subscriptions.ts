import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import {
  Money,
  RenewalAttempt,
  Subscription,
  SubscriptionId,
  SubscriptionPeriod,
  SubscriptionState
} from "@zepay/domain"
import {
  ForbiddenError,
  InternalError,
  InvalidSubscriptionTransitionError,
  RateLimitedError,
  SubscriptionLinkInvalidError,
  SubscriptionNotFoundError,
  UnauthorizedError,
  ValidationFailedError,
  paymentMutationErrors
} from "./errors.ts"
import { MerchantAuth } from "./auth.ts"
import { IdempotentHeaders, cursorFields, pageOf } from "./wire.ts"
import { PublicCheckout } from "./products.ts"

export const SubscriptionPage = pageOf(Subscription)

export type SubscriptionPage = typeof SubscriptionPage.Type

export const SubscriptionDetail = Schema.Struct({
  subscription: Subscription,
  periods: Schema.Array(SubscriptionPeriod),
  renewals: Schema.Array(RenewalAttempt)
})

export type SubscriptionDetail = typeof SubscriptionDetail.Type

export const SubscriptionCounts = Schema.Struct({
  all: Schema.Int,
  active: Schema.Int,
  pastDue: Schema.Int,
  canceling: Schema.Int,
  ended: Schema.Int,
  // Monthly recurring revenue in the currency with the most paying
  // subscriptions, zero when none is paying.
  mrr: Money
})

export type SubscriptionCounts = typeof SubscriptionCounts.Type

export const SubscriptionListQuery = Schema.Struct({
  ...cursorFields,
  state: Schema.optionalKey(SubscriptionState)
})

export type SubscriptionListQuery = typeof SubscriptionListQuery.Type

export const SubscriptionParams = Schema.Struct({ id: SubscriptionId })

export const subscriptionReadErrors = [
  UnauthorizedError,
  ForbiddenError,
  RateLimitedError,
  InternalError,
  SubscriptionNotFoundError
]

export const subscriptionWriteErrors = [
  ...subscriptionReadErrors,
  ValidationFailedError,
  InvalidSubscriptionTransitionError
]

export const SubscriptionsGroup = HttpApiGroup.make("subscriptions")
  .add(
    HttpApiEndpoint.get("list", "/subscriptions", {
      query: SubscriptionListQuery,
      success: SubscriptionPage,
      error: subscriptionReadErrors
    }),
    HttpApiEndpoint.get("counts", "/subscription_counts", {
      success: SubscriptionCounts,
      error: subscriptionReadErrors
    }),
    HttpApiEndpoint.get("get", "/subscriptions/:id", {
      params: SubscriptionParams,
      success: SubscriptionDetail,
      error: subscriptionReadErrors
    }),
    HttpApiEndpoint.post("cancel", "/subscriptions/:id/cancel", {
      params: SubscriptionParams,
      headers: IdempotentHeaders,
      success: Subscription,
      error: subscriptionWriteErrors
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)

export const SubscriberView = Schema.Struct({
  subscription: Subscription,
  canPayRenewal: Schema.Boolean
})

export type SubscriberView = typeof SubscriberView.Type

export const SubscriptionTokenParams = Schema.Struct({
  token: Schema.String.pipe(Schema.check(Schema.isMinLength(20)))
})

export const PublicRenewalRequest = Schema.Struct({
  requestKey: Schema.String.pipe(
    Schema.check(Schema.isMinLength(8)),
    Schema.check(Schema.isMaxLength(200))
  )
})

export type PublicRenewalRequest = typeof PublicRenewalRequest.Type

export const publicSubscriptionErrors = [
  ...paymentMutationErrors,
  SubscriptionLinkInvalidError,
  InvalidSubscriptionTransitionError
]

/**
 * A subscriber's own page. The token in the URL is the only credential and it
 * reveals nothing to a stranger who does not hold it.
 */
export const PublicSubscriptionsGroup = HttpApiGroup.make("publicSubscriptions")
  .add(
    HttpApiEndpoint.get("get", "/public/subscriptions/:token", {
      params: SubscriptionTokenParams,
      success: SubscriberView,
      error: publicSubscriptionErrors
    }),
    HttpApiEndpoint.post("cancel", "/public/subscriptions/:token/cancel", {
      params: SubscriptionTokenParams,
      headers: IdempotentHeaders,
      success: SubscriberView,
      error: publicSubscriptionErrors
    }),
    HttpApiEndpoint.post("renewal", "/public/subscriptions/:token/renewal", {
      params: SubscriptionTokenParams,
      headers: IdempotentHeaders,
      payload: PublicRenewalRequest.pipe(HttpApiSchema.asJson()),
      success: PublicCheckout.pipe(HttpApiSchema.status(201)),
      error: publicSubscriptionErrors
    })
  )
  .prefix("/v1")
