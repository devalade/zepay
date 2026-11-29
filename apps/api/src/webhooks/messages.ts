import { Schema } from "effect"
import type { Option } from "effect"
import { ConnectorAccountId } from "@zepay/domain"
import { ConnectorKind as ConnectorKindSchema, WebhookEvent } from "@zepay/connectors"

/** What the inbound route puts on `PSP_EVENTS` once a payload verified and parsed. */
export const PspEventMessage = Schema.Struct({
  connectorAccountId: ConnectorAccountId,
  connector: ConnectorKindSchema,
  event: WebhookEvent
})

export type PspEventMessage = typeof PspEventMessage.Type

/** What the outbound path puts on `WEBHOOKS_OUT`, and the platform forwards to the DLQ. */
export const DeliveryMessage = Schema.Struct({
  deliveryId: Schema.String
})

export type DeliveryMessage = typeof DeliveryMessage.Type

const PspEventJson = Schema.fromJsonString(Schema.toCodecJson(PspEventMessage))
const DeliveryJson = Schema.fromJsonString(Schema.toCodecJson(DeliveryMessage))

export const encodePspEvent = (message: PspEventMessage): string => Schema.encodeSync(PspEventJson)(message)

export const decodePspEvent = (body: unknown): Option.Option<PspEventMessage> =>
  Schema.decodeUnknownOption(PspEventJson)(body)

/** The DO receives the message as the exact JSON the queue carried. */
export const decodePspEventJson = (json: string): PspEventMessage => Schema.decodeUnknownSync(PspEventJson)(json)

export const encodeDelivery = (message: DeliveryMessage): string => Schema.encodeSync(DeliveryJson)(message)

export const decodeDelivery = (body: unknown): Option.Option<DeliveryMessage> =>
  Schema.decodeUnknownOption(DeliveryJson)(body)
