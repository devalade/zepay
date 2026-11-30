import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { EventId, PaymentEvent, Timestamp, WebhookId } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { requestErrors, writeErrors } from "./errors.ts"
import { IdempotentHeaders, cursorFields, pageOf } from "./wire.ts"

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

export const WebhookEndpointStatus = Schema.Literals(["enabled", "disabled"])

export type WebhookEndpointStatus = typeof WebhookEndpointStatus.Type

export const WebhookEndpoint = Schema.Struct({
  id: WebhookId,
  url: Schema.String,
  description: Schema.optionalKey(Schema.String),
  events: Schema.NonEmptyArray(WebhookEventName),
  status: WebhookEndpointStatus,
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

export const WebhookDeliveryStatus = Schema.Literals(["pending", "succeeded", "failed"])

export type WebhookDeliveryStatus = typeof WebhookDeliveryStatus.Type

export const WebhookDelivery = Schema.Struct({
  id: Schema.String,
  endpointId: WebhookId,
  eventId: EventId,
  status: WebhookDeliveryStatus,
  attempts: Schema.Int,
  lastError: Schema.optionalKey(Schema.String),
  createdAt: Timestamp,
  updatedAt: Timestamp
})

export type WebhookDelivery = typeof WebhookDelivery.Type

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
    HttpApiEndpoint.get("listEvents", "/events", {
      query: EventListQuery,
      success: PaymentEventPage,
      error: requestErrors
    }),
    HttpApiEndpoint.post("replayDelivery", "/webhook_deliveries/:id/replay", {
      params: WebhookDeliveryParams,
      headers: IdempotentHeaders,
      success: WebhookDelivery,
      error: writeErrors
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
