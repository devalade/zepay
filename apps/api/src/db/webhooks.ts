import { Effect } from "effect"
import type { MerchantId, WebhookId } from "@zepay/domain"
import { all, first, run, statement } from "./d1.ts"

export interface WebhookEndpointRow {
  readonly id: string
  readonly merchant_id: string
  readonly url: string
  readonly description: string | null
  readonly events_json: string
  readonly status: "enabled" | "disabled"
  readonly secret: string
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
  readonly created_at: string
  readonly updated_at: string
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

export const markDeliveryPending = (
  db: D1Database,
  merchantId: MerchantId,
  id: string,
  updatedAt: string
): Effect.Effect<WebhookDeliveryRow | undefined> =>
  Effect.gen(function* () {
    yield* run("webhook_deliveries.markPending", () =>
      statement(
        db,
        "UPDATE webhook_deliveries SET status = 'pending', updated_at = ? WHERE id = ? AND merchant_id = ?",
        updatedAt,
        id,
        merchantId
      ).run()
    )
    return yield* first<WebhookDeliveryRow>("webhook_deliveries.byId", () =>
      statement(
        db,
        "SELECT * FROM webhook_deliveries WHERE id = ? AND merchant_id = ?",
        id,
        merchantId
      ).all<WebhookDeliveryRow>()
    )
  })
