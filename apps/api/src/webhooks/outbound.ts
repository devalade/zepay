import { Effect, Option, Schema } from "effect"
import { PaymentEvent } from "@zepay/domain"
import type { EventId, IdGeneratorShape, MerchantId, PaymentIntent } from "@zepay/domain"
import type { WebhookEventName } from "@zepay/api-spec"
import { WebhookEventName as WebhookEventNameSchema } from "@zepay/api-spec"
import {
  deliveryById,
  deliveryEventById,
  enabledWebhookEndpoints,
  endpointByAnyId,
  insertDelivery,
  saveDeliveryAttempt
} from "../db/webhooks.ts"
import type { WebhookEndpointRow } from "../db/webhooks.ts"
import type { PaymentDeps } from "../payments/deps.ts"
import { deliveryContext } from "./context.ts"
import { encodeDelivery } from "./messages.ts"
import { activeSecretsNow, signatureHeader } from "./signing.ts"
import { nowIso } from "../time.ts"

const deliveryAttemptCap = 5
const baseBackoffSeconds = 5
const maxBackoffSeconds = 300

const codecPaymentEvent = Schema.toCodecJson(PaymentEvent)

/** Capped so an endpoint that stays down is retried every five minutes at worst. */
export const backoffSeconds = (attempt: number): number =>
  Math.min(maxBackoffSeconds, baseBackoffSeconds * 2 ** Math.max(0, attempt - 1))

/** Which merchant-facing event announces a payment event, or undefined for an internal one. */
export const webhookEventNameOf = (event: PaymentEvent): WebhookEventName | undefined => {
  switch (event._tag) {
    case "payment_captured":
      return "payment.succeeded"
    case "payment_failed":
      return "payment.failed"
    case "payment_canceled":
      return "payment.canceled"
    case "payment_recovered":
      return "payment.recovered"
    case "refund_recorded":
      return event.refund.state === "succeeded" ? "payment.refunded" : undefined
    case "payment_created":
    case "payment_method_attached":
    case "payment_confirmed":
    case "fraud_checked":
    case "action_required":
    case "action_completed":
    case "attempt_recorded":
    case "payment_authorized":
    case "recovery_scheduled":
    case "recovery_resumed":
      return undefined
    default: {
      const unreachable: never = event
      return unreachable
    }
  }
}

const namesOf = (endpoint: WebhookEndpointRow): ReadonlyArray<WebhookEventName> =>
  Option.getOrElse(
    Schema.decodeUnknownOption(Schema.Array(WebhookEventNameSchema))(JSON.parse(endpoint.events_json)),
    () => []
  )

export interface DeliveryTarget {
  readonly db: D1Database
  readonly ids: IdGeneratorShape
  readonly webhooksOut: Queue
}

/** One delivery row per subscribed endpoint for one named event. */
export const enqueueNamedDeliveries = (
  target: DeliveryTarget,
  merchantId: MerchantId,
  eventId: EventId,
  names: ReadonlyArray<WebhookEventName>,
  at: string
): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (names.length === 0) {
      return
    }
    const endpoints = yield* enabledWebhookEndpoints(target.db, merchantId)
    for (const endpoint of endpoints) {
      const subscribed = namesOf(endpoint)
      if (!names.some((name) => subscribed.includes(name))) {
        continue
      }
      const deliveryId = yield* target.ids.webhookId()
      const inserted = yield* insertDelivery(target.db, {
        id: deliveryId,
        merchantId,
        endpointId: endpoint.id,
        eventId,
        at
      })
      if (!inserted) {
        continue
      }
      yield* Effect.tryPromise({
        try: () => target.webhooksOut.send(encodeDelivery({ deliveryId })),
        catch: (cause) => new Error(`webhooks_out send failed: ${String(cause)}`)
      }).pipe(Effect.orDie)
    }
  })

/**
 * The commit path calls this once per payment write: every new state with a
 * merchant-facing name becomes one delivery row per subscribed endpoint, then
 * one queue message per row that the unique index actually inserted, so a
 * re-projected write never delivers twice.
 */
export const enqueueDeliveries = (
  deps: PaymentDeps,
  intent: PaymentIntent,
  events: ReadonlyArray<PaymentEvent>
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const announced = events.flatMap((event) => {
      const name = webhookEventNameOf(event)
      return name === undefined ? [] : [{ event, name }]
    })
    if (announced.length === 0) {
      return
    }
    const at = yield* nowIso
    for (const { event, name } of announced) {
      yield* enqueueNamedDeliveries(
        { db: deps.db, ids: deps.ids, webhooksOut: deps.webhooksOut },
        intent.merchantId,
        event.eventId,
        [name],
        at
      )
    }
  })

export interface OutboundRequest {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

export interface OutboundResponse {
  readonly status: number
  readonly body: string
}

export type WebhookSender = (request: OutboundRequest) => Promise<OutboundResponse>

export const fetchWebhookSender: WebhookSender = async (request) => {
  const response = await fetch(request.url, {
    method: "POST",
    headers: request.headers,
    body: request.body
  })
  return { status: response.status, body: (await response.text()).slice(0, 500) }
}

export interface DeliveryInput {
  readonly db: D1Database
  readonly deliveryId: string
  readonly attempt: number
  readonly now: string
  readonly timestampSeconds: number
}

export type DeliveryOutcome =
  | { readonly _tag: "skipped"; readonly reason: string }
  | { readonly _tag: "succeeded" }
  | { readonly _tag: "retry"; readonly delaySeconds: number; readonly reason: string }

const retryAfter = (attempt: number, reason: string): DeliveryOutcome => ({
  _tag: "retry",
  delaySeconds: backoffSeconds(attempt),
  reason
})

const retryAt = (now: string, delaySeconds: number): string =>
  new Date(Date.parse(now) + delaySeconds * 1000).toISOString()

/** A settled row is skipped, so a duplicate queue message cannot deliver the same event twice. */
export const attemptDelivery = (
  input: DeliveryInput,
  sender: WebhookSender
): Effect.Effect<DeliveryOutcome> =>
  Effect.gen(function* () {
    const row = yield* deliveryById(input.db, input.deliveryId)
    if (row === undefined) {
      return { _tag: "skipped", reason: "the delivery row is missing" } satisfies DeliveryOutcome
    }
    if (row.status !== "pending") {
      return { _tag: "skipped", reason: `the delivery already ${row.status}` } satisfies DeliveryOutcome
    }
    const endpoint = yield* endpointByAnyId(input.db, row.endpoint_id)
    if (endpoint === undefined) {
      yield* saveDeliveryAttempt(input.db, {
        id: row.id,
        status: "failed",
        attempts: input.attempt,
        lastError: "the endpoint was deleted",
        lastStatusCode: row.last_status_code,
        lastResponseExcerpt: row.last_response_excerpt,
        nextRetryAt: null,
        at: input.now
      })
      return { _tag: "skipped", reason: "the endpoint was deleted" } satisfies DeliveryOutcome
    }
    const stored = yield* deliveryEventById(input.db, row.event_id)
    if (stored === undefined) {
      return retryAfter(input.attempt, "the event is not projected yet")
    }
    const name =
      stored.source === "named"
        ? stored.type
        : webhookEventNameOf(
            yield* Schema.decodeUnknownEffect(codecPaymentEvent)(JSON.parse(stored.event_json)).pipe(
              Effect.orDie
            )
          )
    if (name === null || name === undefined) {
      return { _tag: "skipped", reason: "the event has no merchant-facing name" } satisfies DeliveryOutcome
    }
    const body = JSON.stringify({
      id: row.event_id,
      type: name,
      created: stored.occurred_at,
      data: JSON.parse(stored.event_json) as unknown,
      ...(yield* deliveryContext(input.db, stored))
    })
    const secrets = yield* activeSecretsNow(endpoint)
    const signature = yield* Effect.promise(() => signatureHeader(secrets, input.timestampSeconds, body))
    const outcome = yield* Effect.result(
      Effect.tryPromise({
        try: () =>
          sender({
            url: endpoint.url,
            headers: {
              "content-type": "application/json",
              "user-agent": "Zepay-Webhooks/1",
              "x-zepay-delivery": row.id,
              "x-zepay-event": name,
              "zepay-signature": signature
            },
            body
          }),
        catch: (cause) => (cause instanceof Error ? cause.message : String(cause))
      })
    )
    if (outcome._tag === "Failure") {
      const delaySeconds = backoffSeconds(input.attempt)
      yield* saveDeliveryAttempt(input.db, {
        id: row.id,
        status: "pending",
        attempts: input.attempt,
        lastError: outcome.failure,
        lastStatusCode: null,
        lastResponseExcerpt: null,
        nextRetryAt: retryAt(input.now, delaySeconds),
        at: input.now
      })
      return retryAfter(input.attempt, outcome.failure)
    }
    if (outcome.success.status >= 200 && outcome.success.status < 300) {
      yield* saveDeliveryAttempt(input.db, {
        id: row.id,
        status: "succeeded",
        attempts: input.attempt,
        lastError: null,
        lastStatusCode: outcome.success.status,
        lastResponseExcerpt: outcome.success.body,
        nextRetryAt: null,
        at: input.now
      })
      return { _tag: "succeeded" } satisfies DeliveryOutcome
    }
    const failure = `the endpoint answered ${outcome.success.status}: ${outcome.success.body}`
    const delaySeconds = backoffSeconds(input.attempt)
    yield* saveDeliveryAttempt(input.db, {
      id: row.id,
      status: "pending",
      attempts: input.attempt,
      lastError: failure,
      lastStatusCode: outcome.success.status,
      lastResponseExcerpt: outcome.success.body,
      nextRetryAt: retryAt(input.now, delaySeconds),
      at: input.now
    })
    return retryAfter(input.attempt, failure)
  })

/** The queue's dead-letter path runs this once the platform gave up retrying. */
export const failDelivery = (db: D1Database, deliveryId: string, at: string, reason: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    const row = yield* deliveryById(db, deliveryId)
    if (row === undefined || row.status !== "pending") {
      return
    }
    yield* saveDeliveryAttempt(db, {
      id: row.id,
      status: "failed",
      attempts: Math.max(row.attempts, deliveryAttemptCap),
      lastError: reason,
      lastStatusCode: row.last_status_code,
      lastResponseExcerpt: row.last_response_excerpt,
      nextRetryAt: null,
      at
    })
  })
