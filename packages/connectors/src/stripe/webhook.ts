import { Clock, Effect, Option, Schema } from "effect"
import { ConnectorAuthFailed, ConnectorUnexpectedResponse, Timestamp } from "@zepay/domain"
import type { ConnectorError } from "@zepay/domain"
import { connectorReference } from "../primitives.ts"
import type { DisputeWebhookEvent, WebhookEvent, WebhookRequest } from "../protocol.ts"
import { constantTimeEqual, fromHex, hmacSha256, toHex } from "../simulator/hmac.ts"
import type { StripeConfig } from "./config.ts"
import { snippet } from "./errors.ts"
import { StripeDispute, StripeEventEnvelope, StripePaymentIntent, StripeRefund } from "./schemas.ts"
import { currencyOfStripe, declinedStatusOf, moneyOf, refundStateOf, syncStatusOf } from "./state.ts"

export const stripeSignatureHeader = "stripe-signature"

const millisecondsOfSeconds = 1000

interface ParsedSignature {
  readonly timestamp: number
  readonly signatures: ReadonlyArray<string>
}

const parseSignatureHeader = (header: string): Option.Option<ParsedSignature> => {
  let timestamp: number | null = null
  const signatures: Array<string> = []
  for (const entry of header.split(",")) {
    const separator = entry.indexOf("=")
    if (separator < 0) {
      continue
    }
    const name = entry.slice(0, separator).trim()
    const value = entry.slice(separator + 1).trim()
    if (name === "t") {
      const seconds = Number(value)
      if (!Number.isInteger(seconds) || seconds < 0) {
        return Option.none()
      }
      timestamp = seconds
    }
    if (name === "v1" && value.length > 0) {
      signatures.push(value)
    }
  }
  if (timestamp === null || signatures.length === 0) {
    return Option.none()
  }
  return Option.some({ timestamp, signatures })
}

export const signStripeWebhook = (secret: string, timestampSeconds: number, rawBody: string): string =>
  toHex(hmacSha256(secret, `${timestampSeconds}.${rawBody}`))

const matchesSignature = (secret: string, parsed: ParsedSignature, rawBody: string): boolean => {
  const expected = hmacSha256(secret, `${parsed.timestamp}.${rawBody}`)
  return parsed.signatures.some((signature) => {
    const provided = fromHex(signature)
    return Option.isSome(provided) && constantTimeEqual(expected, provided.value)
  })
}

/**
 * A header may carry several `v1` entries while a signing secret is rolled, and
 * unknown entries are ignored. The timestamp is inside the signed payload, so a
 * tolerance check only needs to reject an old or future `t`.
 */
export const isStripeWebhookSignatureValid = (
  config: StripeConfig,
  request: WebhookRequest,
  nowMillis: number
): boolean => {
  const header = request.headers[stripeSignatureHeader]
  if (header === undefined) {
    return false
  }
  const parsed = parseSignatureHeader(header)
  if (Option.isNone(parsed)) {
    return false
  }
  if (config.webhookToleranceSeconds > 0) {
    const age = Math.abs(nowMillis - parsed.value.timestamp * millisecondsOfSeconds)
    if (age > config.webhookToleranceSeconds * millisecondsOfSeconds) {
      return false
    }
  }
  return matchesSignature(config.webhookSecret, parsed.value, request.rawBody)
}

export const verifyStripeWebhook = (
  config: StripeConfig,
  request: WebhookRequest
): Effect.Effect<void, ConnectorError> =>
  Effect.gen(function*() {
    const now = yield* Clock.currentTimeMillis
    if (!isStripeWebhookSignatureValid(config, request, now)) {
      return yield* new ConnectorAuthFailed()
    }
  })

const occurredAtOf = (createdSeconds: number): Option.Option<Timestamp> =>
  Schema.decodeUnknownOption(Timestamp)(new Date(createdSeconds * millisecondsOfSeconds).toISOString())

const unexpectedEvent = (body: string): Effect.Effect<never, ConnectorUnexpectedResponse> =>
  Effect.fail(new ConnectorUnexpectedResponse({ status: 200, bodySnippet: snippet(body) }))

const paymentEventOf = (
  event: typeof StripeEventEnvelope.Type,
  body: string
): Effect.Effect<WebhookEvent, ConnectorUnexpectedResponse> => {
  const intent = Schema.decodeUnknownOption(StripePaymentIntent)(event.data.object)
  if (Option.isNone(intent)) {
    return unexpectedEvent(body)
  }
  const currency = currencyOfStripe(intent.value.currency)
  const occurredAt = occurredAtOf(event.created)
  if (currency === undefined || Option.isNone(occurredAt)) {
    return unexpectedEvent(body)
  }
  const failure = intent.value.last_payment_error
  const failed = event.type === "payment_intent.payment_failed"
  return Effect.succeed({
    _tag: "payment",
    eventId: event.id,
    occurredAt: occurredAt.value,
    rawType: event.type,
    reference: connectorReference(intent.value.id),
    status:
      failed && failure !== undefined && failure !== null
        ? declinedStatusOf(failure)
        : syncStatusOf(intent.value, currency)
  })
}

const refundEventOf = (
  event: typeof StripeEventEnvelope.Type,
  body: string
): Effect.Effect<WebhookEvent, ConnectorUnexpectedResponse> => {
  const refund = Schema.decodeUnknownOption(StripeRefund)(event.data.object)
  if (Option.isNone(refund)) {
    return unexpectedEvent(body)
  }
  const currency = currencyOfStripe(refund.value.currency)
  const occurredAt = occurredAtOf(event.created)
  const paymentReference = refund.value.payment_intent
  if (currency === undefined || Option.isNone(occurredAt) || paymentReference === undefined || paymentReference === null) {
    return unexpectedEvent(body)
  }
  return Effect.succeed({
    _tag: "refund",
    eventId: event.id,
    occurredAt: occurredAt.value,
    rawType: event.type,
    reference: connectorReference(refund.value.id),
    paymentReference: connectorReference(paymentReference),
    status: refundStateOf(refund.value.status),
    amount: moneyOf(refund.value.amount, currency)
  })
}

const disputeStatusOf = (status: string): DisputeWebhookEvent["status"] => {
  switch (status) {
    case "won":
    case "warning_closed":
    case "prevented":
      return "won"
    case "lost":
      return "lost"
    default:
      return "open"
  }
}

const disputeEventOf = (
  event: typeof StripeEventEnvelope.Type,
  body: string
): Effect.Effect<WebhookEvent, ConnectorUnexpectedResponse> => {
  const dispute = Schema.decodeUnknownOption(StripeDispute)(event.data.object)
  const occurredAt = occurredAtOf(event.created)
  if (Option.isNone(dispute) || Option.isNone(occurredAt)) {
    return unexpectedEvent(body)
  }
  const { payment_intent: payment, reason, status } = dispute.value
  return payment === undefined || payment === null
    ? unexpectedEvent(body)
    : Effect.succeed({
        _tag: "dispute",
        eventId: event.id,
        occurredAt: occurredAt.value,
        rawType: event.type,
        paymentReference: connectorReference(payment),
        status: disputeStatusOf(status),
        fraud: reason === "fraudulent"
      })
}

/**
 * A verified body still has to be an event this adapter normalizes. The event
 * type decides whether `data.object` is a PaymentIntent, a Refund or a Dispute, so the
 * wrong shape fails here instead of being coerced.
 */
export const webhookEventOf = (body: string): Effect.Effect<WebhookEvent, ConnectorUnexpectedResponse> => {
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(StripeEventEnvelope))(body)
  if (Option.isNone(decoded)) {
    return unexpectedEvent(body)
  }
  const event = decoded.value
  if (event.type.startsWith("payment_intent.")) {
    return paymentEventOf(event, body)
  }
  if (event.type.startsWith("refund.")) {
    return refundEventOf(event, body)
  }
  if (event.type.startsWith("charge.dispute.")) {
    return disputeEventOf(event, body)
  }
  return unexpectedEvent(body)
}

export const parseStripeWebhook = (
  config: StripeConfig,
  request: WebhookRequest
): Effect.Effect<WebhookEvent, ConnectorError> =>
  Effect.gen(function*() {
    yield* verifyStripeWebhook(config, request)
    return yield* webhookEventOf(request.rawBody)
  })
