import { Effect } from "effect"
import type { MerchantId, WebhookId } from "@zepay/domain"
import { all, first, run, runChanges, statement } from "./d1.ts"

export interface WebhookEndpointRow {
  readonly id: string
  readonly merchant_id: string
  readonly url: string
  readonly description: string | null
  readonly events_json: string
  readonly status: "enabled" | "disabled"
  readonly secret: string
  readonly previous_secret: string | null
  readonly previous_secret_expires_at: string | null
  readonly created_at: string
}

export interface WebhookDeliveryRow {
  readonly id: string
  readonly merchant_id: string
  readonly endpoint_id: string
  readonly event_id: string
  readonly status: string
  readonly attempts: number
  readonly last_error: string | null
  readonly last_status_code: number | null
  readonly last_response_excerpt: string | null
  readonly last_attempt_at: string | null
  readonly next_retry_at: string | null
  readonly replay_of: string | null
  readonly request_key: string
  readonly created_at: string
  readonly updated_at: string
}

export interface WebhookEventRow {
  readonly event_json: string
  readonly occurred_at: string
  readonly source: "named" | "payment"
  readonly type: string | null
}

export const listWebhookEndpoints = (
  db: D1Database,
  merchantId: MerchantId,
  limit: number
): Effect.Effect<ReadonlyArray<WebhookEndpointRow>> =>
  all<WebhookEndpointRow>("webhook_endpoints.list", () =>
    statement(
      db,
      "SELECT * FROM webhook_endpoints WHERE merchant_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
      merchantId,
      limit
    ).all<WebhookEndpointRow>()
  )

export const enabledWebhookEndpoints = (
  db: D1Database,
  merchantId: MerchantId
): Effect.Effect<ReadonlyArray<WebhookEndpointRow>> =>
  all<WebhookEndpointRow>("webhook_endpoints.enabled", () =>
    statement(
      db,
      "SELECT * FROM webhook_endpoints WHERE merchant_id = ? AND status = 'enabled' ORDER BY created_at",
      merchantId
    ).all<WebhookEndpointRow>()
  )

export const insertWebhookEndpoint = (
  db: D1Database,
  endpoint: {
    readonly id: WebhookId
    readonly merchantId: MerchantId
    readonly url: string
    readonly description: string | null
    readonly events: ReadonlyArray<string>
    readonly secret: string
    readonly at: string
  }
): Effect.Effect<void> =>
  run("webhook_endpoints.insert", () =>
    statement(
      db,
      `INSERT INTO webhook_endpoints (id, merchant_id, url, description, events_json, status, secret, created_at)
       VALUES (?, ?, ?, ?, ?, 'enabled', ?, ?)`,
      endpoint.id,
      endpoint.merchantId,
      endpoint.url,
      endpoint.description,
      JSON.stringify([...endpoint.events]),
      endpoint.secret,
      endpoint.at
    ).run()
  )

export const updateWebhookEndpoint = (
  db: D1Database,
  endpoint: {
    readonly id: WebhookId
    readonly merchantId: MerchantId
    readonly url: string
    readonly description: string | null
    readonly events: ReadonlyArray<string>
    readonly status: "enabled" | "disabled"
  }
): Effect.Effect<void> =>
  run("webhook_endpoints.update", () =>
    statement(
      db,
      `UPDATE webhook_endpoints
       SET url = ?, description = ?, events_json = ?, status = ?
       WHERE id = ? AND merchant_id = ?`,
      endpoint.url,
      endpoint.description,
      JSON.stringify([...endpoint.events]),
      endpoint.status,
      endpoint.id,
      endpoint.merchantId
    ).run()
  )

export const rollWebhookSecret = (
  db: D1Database,
  change: {
    readonly id: WebhookId
    readonly merchantId: MerchantId
    readonly secret: string
    readonly previousSecret: string
    readonly previousSecretExpiresAt: string
  }
): Effect.Effect<void> =>
  run("webhook_endpoints.rollSecret", () =>
    statement(
      db,
      `UPDATE webhook_endpoints
       SET previous_secret = ?, previous_secret_expires_at = ?, secret = ?
       WHERE id = ? AND merchant_id = ?`,
      change.previousSecret,
      change.previousSecretExpiresAt,
      change.secret,
      change.id,
      change.merchantId
    ).run()
  )

export const webhookEndpointById = (
  db: D1Database,
  merchantId: MerchantId,
  id: WebhookId
): Effect.Effect<WebhookEndpointRow | undefined> =>
  first<WebhookEndpointRow>("webhook_endpoints.byId", () =>
    statement(
      db,
      "SELECT * FROM webhook_endpoints WHERE id = ? AND merchant_id = ?",
      id,
      merchantId
    ).all<WebhookEndpointRow>()
  )

export const endpointByAnyId = (
  db: D1Database,
  id: string
): Effect.Effect<WebhookEndpointRow | undefined> =>
  first<WebhookEndpointRow>("webhook_endpoints.byAnyId", () =>
    statement(db, "SELECT * FROM webhook_endpoints WHERE id = ?", id).all<WebhookEndpointRow>()
  )

/**
 * One row per endpoint and event, enforced by the unique index, so a replayed
 * projection of the same payment event does not deliver it twice.
 */
export const insertDelivery = (
  db: D1Database,
  delivery: {
    readonly id: string
    readonly merchantId: MerchantId
    readonly endpointId: string
    readonly eventId: string
    readonly at: string
  }
): Effect.Effect<boolean> =>
  Effect.map(
    runChanges("webhook_deliveries.insert", () =>
      statement(
        db,
        `INSERT INTO webhook_deliveries (id, merchant_id, endpoint_id, event_id, status, attempts, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', 0, ?, ?)
         ON CONFLICT (endpoint_id, event_id) WHERE replay_of IS NULL DO NOTHING`,
        delivery.id,
        delivery.merchantId,
        delivery.endpointId,
        delivery.eventId,
        delivery.at,
        delivery.at
      ).run()
    ),
    (changes) => changes > 0
  )

export const insertReplayDelivery = (
  db: D1Database,
  replay: {
    readonly id: string
    readonly merchantId: MerchantId
    readonly endpointId: string
    readonly eventId: string
    readonly requestKey: string
    readonly replayOf: string
    readonly at: string
  }
): Effect.Effect<void> =>
  run("webhook_deliveries.insertReplay", () =>
    statement(
      db,
      `INSERT INTO webhook_deliveries
         (id, merchant_id, endpoint_id, event_id, status, attempts, replay_of, request_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?)
       ON CONFLICT (endpoint_id, request_key) WHERE request_key <> '' DO NOTHING`,
      replay.id,
      replay.merchantId,
      replay.endpointId,
      replay.eventId,
      replay.replayOf,
      replay.requestKey,
      replay.at,
      replay.at
    ).run()
  )

export const deliveryById = (db: D1Database, id: string): Effect.Effect<WebhookDeliveryRow | undefined> =>
  first<WebhookDeliveryRow>("webhook_deliveries.byId", () =>
    statement(db, "SELECT * FROM webhook_deliveries WHERE id = ?", id).all<WebhookDeliveryRow>()
  )

export const deliveryByRequestKey = (
  db: D1Database,
  endpointId: string,
  requestKey: string
): Effect.Effect<WebhookDeliveryRow | undefined> =>
  first<WebhookDeliveryRow>("webhook_deliveries.byRequestKey", () =>
    statement(
      db,
      "SELECT * FROM webhook_deliveries WHERE endpoint_id = ? AND request_key = ?",
      endpointId,
      requestKey
    ).all<WebhookDeliveryRow>()
  )

export const saveDeliveryAttempt = (
  db: D1Database,
  attempt: {
    readonly id: string
    readonly status: "pending" | "succeeded" | "failed"
    readonly attempts: number
    readonly lastError: string | null
    readonly lastStatusCode: number | null
    readonly lastResponseExcerpt: string | null
    readonly nextRetryAt: string | null
    readonly at: string
  }
): Effect.Effect<void> =>
  run("webhook_deliveries.attempt", () =>
    statement(
      db,
      `UPDATE webhook_deliveries
       SET status = ?, attempts = ?, last_error = ?, last_status_code = ?, last_response_excerpt = ?,
           last_attempt_at = ?, next_retry_at = ?, updated_at = ?
       WHERE id = ?`,
      attempt.status,
      attempt.attempts,
      attempt.lastError,
      attempt.lastStatusCode,
      attempt.lastResponseExcerpt,
      attempt.at,
      attempt.nextRetryAt,
      attempt.at,
      attempt.id
    ).run()
  )

export interface WebhookDeliveryStatRow {
  readonly endpoint_id: string
  readonly succeeded: number
  readonly failed: number
}

export const endpointDeliveryStats = (
  db: D1Database,
  merchantId: MerchantId,
  since: string
): Effect.Effect<ReadonlyArray<WebhookDeliveryStatRow>> =>
  all<WebhookDeliveryStatRow>("webhook_deliveries.stats", () =>
    statement(
      db,
      `SELECT endpoint_id,
              SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END) AS succeeded,
              SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
       FROM webhook_deliveries
       WHERE merchant_id = ? AND created_at >= ?
       GROUP BY endpoint_id`,
      merchantId,
      since
    ).all<WebhookDeliveryStatRow>()
  )

/** Newest first by insertion, because a replay can share a millisecond with its original. */
export const listDeliveries = (
  db: D1Database,
  endpointId: string,
  limit: number,
  cursor: string | undefined
): Effect.Effect<ReadonlyArray<WebhookDeliveryRow>> =>
  cursor === undefined
    ? all<WebhookDeliveryRow>("webhook_deliveries.list", () =>
        statement(
          db,
          "SELECT * FROM webhook_deliveries WHERE endpoint_id = ? ORDER BY rowid DESC LIMIT ?",
          endpointId,
          limit
        ).all<WebhookDeliveryRow>()
      )
    : all<WebhookDeliveryRow>("webhook_deliveries.listAfter", () =>
        statement(
          db,
          `SELECT * FROM webhook_deliveries
           WHERE endpoint_id = ?
             AND rowid < (SELECT rowid FROM webhook_deliveries WHERE id = ?)
           ORDER BY rowid DESC LIMIT ?`,
          endpointId,
          cursor,
          limit
        ).all<WebhookDeliveryRow>()
      )

export const deliveryEventById = (
  db: D1Database,
  eventId: string
): Effect.Effect<WebhookEventRow | undefined> =>
  first<WebhookEventRow>("payment_events.byEventId", () =>
    statement(
      db,
      `SELECT data_json AS event_json, occurred_at, 'named' AS source, type FROM webhook_events WHERE event_id = ?
       UNION ALL
       SELECT event_json, occurred_at, 'payment' AS source, NULL AS type FROM payment_events WHERE event_id = ?
       LIMIT 1`,
      eventId,
      eventId
    ).all<WebhookEventRow>()
  )

/** A subscription event is not a payment event, so it keeps its own payload. */
export const insertNamedEvent = (
  db: D1Database,
  event: {
    readonly eventId: string
    readonly merchantId: string
    readonly type: string
    readonly dataJson: string
    readonly at: string
  }
): Effect.Effect<void> =>
  run("webhook_events.insert", () =>
    statement(
      db,
      `INSERT INTO webhook_events (event_id, merchant_id, type, data_json, occurred_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (event_id) DO NOTHING`,
      event.eventId,
      event.merchantId,
      event.type,
      event.dataJson,
      event.at
    ).run()
  )
