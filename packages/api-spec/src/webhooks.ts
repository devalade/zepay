import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { DeclineCode, EventId, PaymentEvent, Timestamp, WebhookId } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { requestErrors, webhookReadErrors, webhookWriteErrors, writeErrors } from "./errors.ts"
import { PaymentView } from "./payments.ts"
import { ApiKeyMode, IdempotentHeaders, cursorFields, pageOf } from "./wire.ts"

export const webhookEventNames = [
  "payment.succeeded",
  "payment.failed",
  "payment.canceled",
  "payment.refunded",
  "payment.recovered",
  "payout.succeeded",
  "payout.failed",
  "subscription.created",
  "subscription.renewed",
  "subscription.past_due",
  "subscription.canceled",
  "subscription.ended",
  "reconciliation.mismatch_found"
] as const

export const WebhookEventName = Schema.Literals(webhookEventNames)

export type WebhookEventName = typeof WebhookEventName.Type

/** A test send names an event no endpoint can subscribe to, so it is not in the list above. */
export const webhookTestEventName = "webhook.test"

export const WebhookDeliveryEventName = Schema.Literals([...webhookEventNames, webhookTestEventName])

export type WebhookDeliveryEventName = typeof WebhookDeliveryEventName.Type

export const WebhookUser = Schema.Struct({
  /** The merchant's own ID for the person, as the checkout gave it. */
  id: Schema.String,
  email: Schema.optionalKey(Schema.String)
})

export type WebhookUser = typeof WebhookUser.Type

/**
 * What a payment or subscription delivery says beside its `data`, so a merchant
 * can act on it without calling the API back.
 */
export const WebhookContext = Schema.Struct({
  /** Test payments reach the same endpoints as live ones. */
  mode: Schema.optionalKey(ApiKeyMode),
  /** Absent when the shopper came from a public payment page. */
  user: Schema.optionalKey(WebhookUser),
  /** The payment as it is when the delivery is sent. */
  payment: Schema.optionalKey(PaymentView),
  /** Why the payment failed. */
  error: Schema.optionalKey(
    Schema.Struct({
      code: Schema.String,
      message: Schema.String,
      retryable: Schema.Boolean,
      decline_code: Schema.optionalKey(DeclineCode)
    })
  )
})

export type WebhookContext = typeof WebhookContext.Type

// The scheme, then a host name or a bracketed IPv6 address, then an optional
// port and path. A user name or password (`@`) is not part of a host.
const webhookAddress = /^https?:\/\/(?:\[[\da-f:.]+\]|[^\s/\\?#@:%[\]<>^|]+)(?::\d{1,5})?(?:[/?#]\S*)?$/iu

export const isWebhookAddress = (value: string): boolean => webhookAddress.test(value.trim())

export const WebhookEndpointStatus = Schema.Literals(["enabled", "disabled"])

export type WebhookEndpointStatus = typeof WebhookEndpointStatus.Type

export const WebhookEndpointStats = Schema.Struct({
  succeeded: Schema.Int,
  failed: Schema.Int
})

export type WebhookEndpointStats = typeof WebhookEndpointStats.Type

export const WebhookEndpoint = Schema.Struct({
  id: WebhookId,
  url: Schema.String,
  description: Schema.optionalKey(Schema.String),
  events: Schema.NonEmptyArray(WebhookEventName),
  status: WebhookEndpointStatus,
  /** Only the single-endpoint read carries the secret, for the console's reveal. */
  secret: Schema.optionalKey(Schema.String),
  /** Settled deliveries over the last 24 hours, for the list's success rate. */
  stats24h: Schema.optionalKey(WebhookEndpointStats),
  createdAt: Timestamp
})

export type WebhookEndpoint = typeof WebhookEndpoint.Type

export const WebhookEndpointPage = pageOf(WebhookEndpoint)

export const WebhookEndpointCreateRequest = Schema.Struct({
  url: Schema.String,
  description: Schema.optionalKey(Schema.String),
  events: Schema.NonEmptyArray(WebhookEventName)
})

export type WebhookEndpointCreateRequest = typeof WebhookEndpointCreateRequest.Type

export const WebhookEndpointCreated = Schema.Struct({
  endpoint: WebhookEndpoint,
  secret: Schema.String
})

export type WebhookEndpointCreated = typeof WebhookEndpointCreated.Type

export const WebhookEndpointParams = Schema.Struct({ id: WebhookId })

export const WebhookEndpointUpdateRequest = Schema.Struct({
  url: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  events: Schema.optionalKey(Schema.NonEmptyArray(WebhookEventName)),
  enabled: Schema.optionalKey(Schema.Boolean)
})

export type WebhookEndpointUpdateRequest = typeof WebhookEndpointUpdateRequest.Type

export const WebhookEndpointSecret = Schema.Struct({ secret: Schema.String })

export type WebhookEndpointSecret = typeof WebhookEndpointSecret.Type

export const WebhookDeliveryStatus = Schema.Literals(["pending", "succeeded", "failing", "failed"])

export type WebhookDeliveryStatus = typeof WebhookDeliveryStatus.Type

export const WebhookDelivery = Schema.Struct({
  id: Schema.String,
  endpointId: WebhookId,
  eventId: EventId,
  eventType: Schema.optionalKey(WebhookDeliveryEventName),
  status: WebhookDeliveryStatus,
  attempts: Schema.Int,
  lastStatusCode: Schema.optionalKey(Schema.Int),
  lastError: Schema.optionalKey(Schema.String),
  lastResponseExcerpt: Schema.optionalKey(Schema.String),
  lastAttemptAt: Schema.optionalKey(Timestamp),
  nextRetryAt: Schema.optionalKey(Timestamp),
  createdAt: Timestamp,
  updatedAt: Timestamp
})

export type WebhookDelivery = typeof WebhookDelivery.Type

export const WebhookDeliveryPage = pageOf(WebhookDelivery)

export type WebhookDeliveryPage = typeof WebhookDeliveryPage.Type

export const PaymentEventPage = pageOf(PaymentEvent)

export type PaymentEventPage = typeof PaymentEventPage.Type

export const EventListQuery = Schema.Struct({
  ...cursorFields,
  q: Schema.optionalKey(Schema.String)
})

export type EventListQuery = typeof EventListQuery.Type

export const WebhookDeliveryParams = Schema.Struct({ id: Schema.String })

export const WebhooksGroup = HttpApiGroup.make("webhooks")
  .add(
    HttpApiEndpoint.get("listEndpoints", "/webhook_endpoints", {
      query: Schema.Struct(cursorFields),
      success: WebhookEndpointPage,
      error: requestErrors
    }),
    HttpApiEndpoint.post("createEndpoint", "/webhook_endpoints", {
      headers: IdempotentHeaders,
      payload: WebhookEndpointCreateRequest.pipe(HttpApiSchema.asJson()),
      success: WebhookEndpointCreated.pipe(HttpApiSchema.status(201)),
      error: writeErrors
    }),
    HttpApiEndpoint.get("getEndpoint", "/webhook_endpoints/:id", {
      params: WebhookEndpointParams,
      success: WebhookEndpoint,
      error: webhookReadErrors
    }),
    HttpApiEndpoint.patch("updateEndpoint", "/webhook_endpoints/:id", {
      params: WebhookEndpointParams,
      headers: IdempotentHeaders,
      payload: WebhookEndpointUpdateRequest.pipe(HttpApiSchema.asJson()),
      success: WebhookEndpoint,
      error: webhookWriteErrors
    }),
    HttpApiEndpoint.post("rollSecret", "/webhook_endpoints/:id/roll_secret", {
      params: WebhookEndpointParams,
      headers: IdempotentHeaders,
      success: WebhookEndpointSecret,
      error: webhookWriteErrors
    }),
    HttpApiEndpoint.post("testEndpoint", "/webhook_endpoints/:id/test", {
      params: WebhookEndpointParams,
      headers: IdempotentHeaders,
      success: WebhookDelivery,
      error: webhookWriteErrors
    }),
    HttpApiEndpoint.get("listDeliveries", "/webhook_endpoints/:id/deliveries", {
      params: WebhookEndpointParams,
      query: Schema.Struct(cursorFields),
      success: WebhookDeliveryPage,
      error: webhookReadErrors
    }),
    HttpApiEndpoint.get("listEvents", "/events", {
      query: EventListQuery,
      success: PaymentEventPage,
      error: requestErrors
    }),
    HttpApiEndpoint.post("replayDelivery", "/webhook_deliveries/:id/replay", {
      params: WebhookDeliveryParams,
      headers: IdempotentHeaders,
      success: WebhookDelivery,
      error: webhookWriteErrors
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
