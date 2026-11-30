import { Effect, Option, Schema } from "effect"
import { ConnectorAuthFailed, ConnectorUnexpectedResponse } from "@zepay/domain"
import type { WebhookEvent, WebhookRequest } from "../protocol.ts"
import { connectorReference } from "../primitives.ts"
import { CkoWebhook } from "./schemas.ts"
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

export const parseCheckoutWebhook = (
  secret: string,
  request: WebhookRequest
): Effect.Effect<WebhookEvent, ConnectorAuthFailed | ConnectorUnexpectedResponse> =>
  Effect.gen(function*() {
    if (!verifyCheckoutWebhook(secret, request)) {
      return yield* new ConnectorAuthFailed()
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
