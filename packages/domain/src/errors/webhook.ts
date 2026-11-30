import { Schema } from "effect"

export class WebhookEndpointNotFound extends Schema.TaggedError<WebhookEndpointNotFound>()(
  "WebhookEndpointNotFound",
  { endpointId: Schema.String }
) {}

export class WebhookDeliveryNotFound extends Schema.TaggedError<WebhookDeliveryNotFound>()(
  "WebhookDeliveryNotFound",
  { deliveryId: Schema.String }
) {}

export class WebhookDeliveryNotReplayable extends Schema.TaggedError<WebhookDeliveryNotReplayable>()(
  "WebhookDeliveryNotReplayable",
  { deliveryId: Schema.String, status: Schema.String }
) {}

export const WebhookError = Schema.Union([
  WebhookEndpointNotFound,
  WebhookDeliveryNotFound,
  WebhookDeliveryNotReplayable
])

export type WebhookError = typeof WebhookError.Type
