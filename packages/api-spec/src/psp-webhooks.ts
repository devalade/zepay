import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { ConnectorAccountId } from "@zepay/domain"
import { InternalError } from "./errors.ts"
import { ConnectorName } from "./wire.ts"

export const PspWebhookAcknowledgement = Schema.Struct({
  received: Schema.Literal(true)
})

export type PspWebhookAcknowledgement = typeof PspWebhookAcknowledgement.Type

export const PspWebhookParams = Schema.Struct({
  connector: ConnectorName,
  connectorAccountId: ConnectorAccountId
})

export const PspWebhooksGroup = HttpApiGroup.make("pspWebhooks").add(
  // PSPs post `application/json`, and the signature covers the raw bytes, so the
  // body is read as text rather than decoded into a schema.
  HttpApiEndpoint.post("receive", "/webhooks/:connector/:connectorAccountId", {
    params: PspWebhookParams,
    payload: Schema.String.pipe(HttpApiSchema.asText({ contentType: "application/json" })),
    success: PspWebhookAcknowledgement,
    error: [InternalError]
  })
)
