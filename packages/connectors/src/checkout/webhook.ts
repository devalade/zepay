import { Effect, Option, Schema } from "effect"
import { ConnectorAuthFailed, ConnectorUnexpectedResponse } from "@zepay/domain"
import type { DisputeWebhookEvent, WebhookEvent, WebhookRequest } from "../protocol.ts"
import { connectorReference } from "../primitives.ts"
import { CkoDisputeWebhook, CkoWebhook } from "./schemas.ts"
import { constantTimeEqual, fromHex, hmacSha256, toHex } from "./signature.ts"
import { refundWebhookStatusOf, webhookPaymentStatusOf } from "./status.ts"

export const checkoutSignatureHeader = "cko-signature"

export const checkoutWebhookSignature = (secret: string, rawBody: string): string =>
  toHex(hmacSha256(secret, rawBody))

export const verifyCheckoutWebhook = (secret: string, request: WebhookRequest): boolean => {
  const provided = request.headers[checkoutSignatureHeader]
  if (provided === undefined) {
    return false
  }
  return Option.match(fromHex(provided.trim().toLowerCase()), {
    onNone: () => false,
    onSome: (bytes) => constantTimeEqual(hmacSha256(secret, request.rawBody), bytes)
  })
}

const ignored = (rawBody: string, detail: string): ConnectorUnexpectedResponse =>
  new ConnectorUnexpectedResponse({ status: 400, bodySnippet: `${detail}: ${rawBody.slice(0, 160)}` })

const disputeStatusOf = (type: string): DisputeWebhookEvent["status"] | undefined => {
  switch (type) {
    case "dispute_received":
    case "dispute_evidence_required":
      return "open"
    case "dispute_won":
    case "dispute_arbitration_won":
    case "dispute_canceled":
      return "won"
    case "dispute_lost":
    case "dispute_arbitration_lost":
    case "dispute_accepted":
    case "dispute_expired":
      return "lost"
    default:
      return undefined
  }
}

const disputeEventOf = (rawBody: string): WebhookEvent | undefined => {
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(CkoDisputeWebhook))(rawBody)
  if (Option.isNone(decoded)) {
    return undefined
  }
  const { created_on: occurredAt, data, id: eventId, type: rawType } = decoded.value
  const status = disputeStatusOf(rawType)
  return status === undefined
    ? undefined
    : {
        _tag: "dispute",
        eventId,
        occurredAt,
        rawType,
        paymentReference: connectorReference(data.payment_id),
        status,
        fraud: data.category === "fraudulent"
      }
}

export const parseCheckoutWebhook = (
  secret: string,
  request: WebhookRequest
): Effect.Effect<WebhookEvent, ConnectorAuthFailed | ConnectorUnexpectedResponse> =>
  Effect.gen(function*() {
    if (!verifyCheckoutWebhook(secret, request)) {
      return yield* new ConnectorAuthFailed()
    }
    const dispute = disputeEventOf(request.rawBody)
    if (dispute !== undefined) {
      return dispute
    }
    const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(CkoWebhook))(request.rawBody)
    if (Option.isNone(decoded)) {
      return yield* ignored(request.rawBody, "unreadable webhook payload")
    }
    const event = decoded.value

    const refundStatus = refundWebhookStatusOf(event.type)
    if (refundStatus !== null) {
      const { action_id, amount, currency } = event.data
      if (action_id === undefined || amount === undefined || currency === undefined) {
        return yield* ignored(request.rawBody, "refund event without action_id, amount or currency")
      }
      return {
        _tag: "refund",
        eventId: event.id,
        occurredAt: event.created_on,
        rawType: event.type,
        reference: connectorReference(action_id),
        paymentReference: connectorReference(event.data.id),
        status: refundStatus,
        amount: { currency, amount: BigInt(amount) }
      }
    }

    const status = webhookPaymentStatusOf(event.type, event.data)
    if (status === null) {
      return yield* ignored(request.rawBody, `unsupported event type ${event.type}`)
    }
    return {
      _tag: "payment",
      eventId: event.id,
      occurredAt: event.created_on,
      rawType: event.type,
      reference: connectorReference(event.data.id),
      status
    }
  })
