import { Effect, Schema } from "effect"
import type { MerchantId, WebhookId } from "@zepay/domain"
import {
  WebhookDeliveryNotFound,
  WebhookDeliveryNotReplayable,
  WebhookEndpointNotFound,
  WebhookId as WebhookIdSchema
} from "@zepay/domain"
import { deliveryByRequestKey, deliveryById, insertReplayDelivery, webhookEndpointById } from "../db/webhooks.ts"
import type { WebhookDeliveryRow } from "../db/webhooks.ts"
import { encodeDelivery } from "./messages.ts"

/**
 * Replay writes a new delivery row for the same event and endpoint, then
 * enqueues it. The request key is the idempotency contract: two replays of the
 * same delivery with one key return the row the first one created.
 */
export const replayDelivery = Effect.fn("replayDelivery")(function* (
  env: Env,
  merchantId: MerchantId,
  deliveryId: string,
  requestKey: string,
  id: WebhookId,
  at: string
): Effect.fn.Return<
  WebhookDeliveryRow,
  WebhookDeliveryNotFound | WebhookDeliveryNotReplayable | WebhookEndpointNotFound
> {
  const original = yield* deliveryById(env.DB, deliveryId)
  if (original === undefined || original.merchant_id !== merchantId) {
    return yield* new WebhookDeliveryNotFound({ deliveryId })
  }
  if (original.status === "succeeded") {
    return yield* new WebhookDeliveryNotReplayable({ deliveryId, status: original.status })
  }
  const endpointId = yield* Schema.decodeUnknownEffect(WebhookIdSchema)(original.endpoint_id).pipe(Effect.orDie)
  const endpoint = yield* webhookEndpointById(env.DB, merchantId, endpointId)
  if (endpoint === undefined) {
    return yield* new WebhookEndpointNotFound({ endpointId: original.endpoint_id })
  }
  const seen = yield* deliveryByRequestKey(env.DB, original.endpoint_id, requestKey)
  if (seen !== undefined) {
    return seen
  }
  yield* insertReplayDelivery(env.DB, {
    id,
    merchantId,
    endpointId: original.endpoint_id,
    eventId: original.event_id,
    requestKey,
    replayOf: original.id,
    at
  })
  // The unique index makes a concurrent replay of the same key a no-op, so the
  // row that exists afterwards is the one to return and enqueue.
  const row = (yield* deliveryByRequestKey(env.DB, original.endpoint_id, requestKey)) ?? (yield* deliveryById(env.DB, id))
  if (row === undefined) {
    return yield* Effect.die(new Error("a replayed delivery row was not visible after insert"))
  }
  if (row.id === id) {
    yield* Effect.tryPromise({
      try: () => env.WEBHOOKS_OUT.send(encodeDelivery({ deliveryId: id })),
      catch: (cause) => new Error(`webhooks_out send failed: ${String(cause)}`)
    }).pipe(Effect.orDie)
  }
  return row
})
