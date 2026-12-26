import { DateTime, Effect, Option, Schema } from "effect"
import { ConnectorAuthFailed, ConnectorUnexpectedResponse, Timestamp } from "@zepay/domain"
import type { ConnectorError, Money, RefundState } from "@zepay/domain"
import { connectorReference } from "../primitives.ts"
import type { WebhookEvent, WebhookRequest } from "../protocol.ts"
import { refundStateOf, syncStatusOf } from "./codes.ts"
import { toMoney } from "./money.ts"
import { DisputeEventData, PaymentEventData, RefundEventData, WebhookEnvelope } from "./schemas.ts"

export const paystackSignatureHeader = "x-paystack-signature"

const fromHex = (value: string): Option.Option<Uint8Array> => {
  if (value.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(value)) {
    return Option.none()
  }
  const bytes = new Uint8Array(new ArrayBuffer(value.length / 2))
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16)
  }
  return Option.some(bytes)
}

const constantTimeEqual = (left: Uint8Array, right: Uint8Array): boolean => {
  if (left.length !== right.length) {
    return false
  }
  let difference = 0
  for (let index = 0; index < left.length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0)
  }
  return difference === 0
}

/**
 * HMAC-SHA512 over the raw body with the secret key. WebCrypto computes it so
 * the adapter carries no hand-rolled SHA-512; an unreadable digest is a platform
 * defect, while a mismatch is a rejected signature.
 */
const signatureOf = (secret: string, rawBody: string): Effect.Effect<Uint8Array> =>
  Effect.promise(async () => {
    const encoder = new TextEncoder()
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-512" }, false, [
      "sign"
    ])
    const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody))
    return new Uint8Array(digest)
  })

export const verifyPaystackWebhook = (secret: string, request: WebhookRequest): Effect.Effect<void, ConnectorAuthFailed> =>
  Effect.gen(function*() {
    const provided = request.headers[paystackSignatureHeader]
    if (provided === undefined) {
      return yield* new ConnectorAuthFailed()
    }
    const expected = yield* signatureOf(secret, request.rawBody)
    const received = fromHex(provided)
    if (Option.isNone(received) || !constantTimeEqual(expected, received.value)) {
      return yield* new ConnectorAuthFailed()
    }
  })

const firstTimestampOf = (values: ReadonlyArray<DateTime.Utc | null | undefined>): Option.Option<DateTime.Utc> => {
  for (const value of values) {
    if (value !== null && value !== undefined) {
      return Option.some(value)
    }
  }
  return Option.none()
}

const idPartOf = (id: number | string | null | undefined, fallback: string): string =>
  id === null || id === undefined ? fallback : String(id)

const rejected = (request: WebhookRequest): ConnectorUnexpectedResponse =>
  new ConnectorUnexpectedResponse({ status: 400, bodySnippet: request.rawBody.slice(0, 200) })

const paymentEventOf = (rawType: string, raw: unknown): Option.Option<WebhookEvent> =>
  Option.flatMap(Schema.decodeUnknownOption(PaymentEventData)(raw), (data) => {
    const occurredAt = firstTimestampOf([data.paid_at, data.created_at, data.updated_at])
    const status = syncStatusOf(data.status, {
      amount: data.amount ?? undefined,
      currency: data.currency ?? undefined,
      gatewayResponse: data.gateway_response ?? undefined,
      gatewayResponseCode: data.gateway_response_code ?? undefined,
      message: data.message ?? undefined,
      displayText: data.display_text ?? undefined,
      url: undefined
    })
    if (Option.isNone(occurredAt) || Option.isNone(status)) {
      return Option.none()
    }
    return Option.some<WebhookEvent>({
      _tag: "payment",
      eventId: `${rawType}:${idPartOf(data.id, data.reference)}`,
      occurredAt: occurredAt.value,
      rawType,
      reference: connectorReference(data.reference),
      status: status.value
    })
  })

const refundMoneyOf = (amount: number | null | undefined, currency: string | null | undefined): Option.Option<Money> =>
  amount === null || amount === undefined || currency === null || currency === undefined
    ? Option.none()
    : toMoney(amount, currency)

const refundEventOf = (rawType: string, occurredAt: DateTime.Utc, raw: unknown): Option.Option<WebhookEvent> =>
  Option.flatMap(Schema.decodeUnknownOption(RefundEventData)(raw), (data) => {
    const state: Option.Option<RefundState> = refundStateOf(rawType.replace("refund.", ""))
    const paymentReference = Option.fromNullishOr(data.transaction?.reference ?? data.transaction_reference)
    const refundReference = Option.fromNullishOr(data.refund_reference ?? idPartOf(data.id, ""))
    const money = refundMoneyOf(data.amount, data.currency)
    if (Option.isNone(state) || Option.isNone(paymentReference) || Option.isNone(refundReference) || Option.isNone(money)) {
      return Option.none()
    }
    return Option.some<WebhookEvent>({
      _tag: "refund",
      eventId: `${rawType}:${refundReference.value}`,
      occurredAt,
      rawType,
      reference: connectorReference(refundReference.value),
      paymentReference: connectorReference(paymentReference.value),
      status: state.value,
      amount: money.value
    })
  })

// Paystack asks the seller to accept or decline a dispute. Declined and closed
// means the money stayed.
const disputeEventOf = (rawType: string, raw: unknown): Option.Option<WebhookEvent> =>
  Option.map(Schema.decodeUnknownOption(DisputeEventData)(raw), (data) => ({
    _tag: "dispute",
    eventId: `${rawType}:${String(data.id)}`,
    occurredAt: Option.getOrElse(firstTimestampOf([data.created_at, data.createdAt]), () => unknownOccurredAt),
    rawType,
    paymentReference: connectorReference(data.transaction.reference),
    status: rawType !== "charge.dispute.resolve" ? "open" : data.resolution === "declined" ? "won" : "lost",
    fraud: data.category === "fraud"
  }))

const refundTimeSchema = Schema.Struct({
  refunded_at: Schema.optional(Schema.NullOr(Timestamp)),
  created_at: Schema.optional(Schema.NullOr(Timestamp)),
  createdAt: Schema.optional(Schema.NullOr(Timestamp))
})

const refundTimestampOf = (raw: unknown): Option.Option<DateTime.Utc> =>
  Option.flatMap(Schema.decodeUnknownOption(refundTimeSchema)(raw), (value) =>
    firstTimestampOf([value.refunded_at, value.created_at, value.createdAt])
  )

/**
 * Some documented `refund.*` payloads carry no timestamp at all, so a missing
 * time becomes the epoch. Rejecting the event would make Paystack retry it for
 * 72 hours over a field it never sent.
 */
const unknownOccurredAt = DateTime.makeUnsafe(0)

export const parsePaystackWebhook = (secret: string, request: WebhookRequest): Effect.Effect<WebhookEvent, ConnectorError> =>
  Effect.gen(function*() {
    yield* verifyPaystackWebhook(secret, request)
    const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(WebhookEnvelope))(request.rawBody)
    if (Option.isNone(decoded)) {
      return yield* rejected(request)
    }
    const { event, data } = decoded.value
    if (event.startsWith("charge.dispute.")) {
      const parsed = disputeEventOf(event, data)
      if (Option.isNone(parsed)) {
        return yield* rejected(request)
      }
      return parsed.value
    }
    if (event.startsWith("charge.")) {
      const parsed = paymentEventOf(event, data)
      if (Option.isNone(parsed)) {
        return yield* rejected(request)
      }
      return parsed.value
    }
    if (event.startsWith("refund.")) {
      const parsed = refundEventOf(event, Option.getOrElse(refundTimestampOf(data), () => unknownOccurredAt), data)
      if (Option.isNone(parsed)) {
        return yield* rejected(request)
      }
      return parsed.value
    }
    return yield* rejected(request)
  })
