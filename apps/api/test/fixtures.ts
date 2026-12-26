import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { Schema } from "effect"
import { expect, vi } from "vitest"
import { RoutingKey } from "@zepay/core"
import { ERRORS_DOC_URL, WireErrorBody } from "@zepay/api-spec"
import { encodePatch } from "../src/payments/protocol.ts"

export const merchantId = "mer_01ARZ3NDEKTSV4RRFFQ69G5FAV"
export const otherMerchantId = "mer_01ARZ3NDEKTSV4RRFFQ69G5FBW"
export const apiKey = "sk_test_0123456789abcdef0123456789abcdef0123456789abcdef"
const createdAt = "2026-01-01T00:00:00.000Z"

export const hexOf = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")

export const hashOf = async (plaintext: string): Promise<string> =>
  hexOf(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(plaintext)))

export const seedMerchant = async (id: string, key: string, mode: "test" | "live" = "test"): Promise<void> => {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO merchants (id, name, email, country, status, created_at, updated_at)
     VALUES (?, ?, NULL, 'NG', 'active', ?, ?)`
  )
    .bind(id, `Merchant ${id.slice(-4)}`, createdAt, createdAt)
    .run()
  await env.DB.prepare(
    `INSERT OR IGNORE INTO api_keys (id, merchant_id, kind, mode, key_hash, prefix, status, created_at)
     VALUES (?, ?, 'secret', ?, ?, ?, 'active', ?)`
  )
    .bind(`key_${id.slice(4)}`, id, mode, await hashOf(key), key.slice(0, 12), createdAt)
    .run()
}

export const resetData = async (): Promise<void> => {
  for (const table of [
    "mail_outbox",
    "payment_verdicts",
    "subscription_reminders",
    "subscription_renewals",
    "subscription_periods",
    "subscriptions",
    "auth_rate_limits",
    "sessions",
    "sign_in_links",
    "checkout_sessions",
    "checkouts",
    "webhook_deliveries",
    "webhook_endpoints",
    "payment_references",
    "refund_references",
    "payout_references",
    "payout_idempotency",
    "payouts",
    "reconciliation_mismatches",
    "reconciliation_runs",
    "ledger_entries",
    "payment_events",
    "card_tries",
    "refunds",
    "payments",
    "fraud_velocity",
    "fraud_configs",
    "routing_configs",
    "connector_accounts",
    "currency_prices",
    "prices",
    "product_images",
    "products",
    "exchange_rates",
    "api_keys",
    "merchants"
  ]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run()
  }
}

export const seed = async (): Promise<void> => {
  await seedMerchant(merchantId, apiKey)
}

export const authHeaders = (key: string = apiKey) => ({
  authorization: `Bearer ${key}`,
  "content-type": "application/json",
  "idempotency-key": crypto.randomUUID()
})

export const post = (path: string, body: unknown, key: string = apiKey): Promise<Response> =>
  SELF.fetch(`https://api.zepay.test${path}`, {
    method: "POST",
    headers: authHeaders(key),
    body: JSON.stringify(body)
  })

export const postWithKey = (path: string, body: unknown, idempotencyKey: string): Promise<Response> =>
  SELF.fetch(`https://api.zepay.test${path}`, {
    method: "POST",
    headers: { ...authHeaders(), "idempotency-key": idempotencyKey },
    body: JSON.stringify(body)
  })

export const put = (path: string, body: unknown, key: string = apiKey): Promise<Response> =>
  SELF.fetch(`https://api.zepay.test${path}`, {
    method: "PUT",
    headers: authHeaders(key),
    body: JSON.stringify(body)
  })

export const get = (path: string, key: string = apiKey): Promise<Response> =>
  SELF.fetch(`https://api.zepay.test${path}`, { headers: { authorization: `Bearer ${key}` } })

export const patch = (path: string, body: unknown, key: string = apiKey): Promise<Response> =>
  SELF.fetch(`https://api.zepay.test${path}`, {
    method: "PATCH",
    headers: authHeaders(key),
    body: JSON.stringify(body)
  })

export const addSimulator = async (credentials: Record<string, string> = {}) => {
  const response = await post("/v1/connector_accounts", { connector: "simulator", credentials })
  expect(response.status).toBe(201)
  return Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await response.json())
}

export interface PreferredRoute {
  readonly network?: string
  readonly method?: "card" | "mobile_money" | "bank_transfer" | "wallet_redirect"
  readonly currency?: string
  readonly country?: string
  readonly amountBand?: "under_1e3" | "1e3_to_1e4" | "1e4_to_1e5" | "1e5_to_1e6" | "over_1e6"
  readonly direction?: "payment" | "payout"
}

const random = Math.random

/**
 * Seeds a strong success record for one account on one routing key, so a test
 * can force the first pick now that merchants no longer write routing rules.
 * Routing sends one payment in twenty to a random account to keep learning;
 * draws start above that share, so the pick holds every time.
 */
export const preferAccount = async (
  connectorAccountId: string,
  options: PreferredRoute = {}
): Promise<void> => {
  const key = Schema.decodeUnknownSync(RoutingKey)({
    connectorAccountId,
    method: options.method ?? "card",
    currency: options.currency ?? "NGN",
    country: options.country ?? "NG",
    amountBand: options.amountBand ?? "1e3_to_1e4",
    ...(options.network === undefined ? undefined : { network: options.network }),
    ...(options.direction === undefined ? undefined : { direction: options.direction })
  })
  vi.spyOn(Math, "random").mockImplementation(() => 0.05 + random() * 0.95)
  const stub = env.ROUTER_STATS.get(env.ROUTER_STATS.idFromName(merchantId))
  await stub.commit(encodePatch({ stats: [{ key, stats: { alpha: 100_000, beta: 1 } }], breakers: {} }))
}

export const cardPayment = (amount: string = "5000") => ({
  amount: { currency: "NGN", amount },
  paymentMethod: { _tag: "card", token: `tok_${"01ARZ3NDEKTSV4RRFFQ69G5FAV"}` },
  confirm: true
})

const baseErrorKeys = ["code", "doc_url", "message", "retryable", "trace_id", "type"] as const

export interface ExpectedErrorBody {
  readonly status: number
  readonly type: string
  readonly code: string
  readonly message: string
  readonly retryable: boolean
  readonly extraKeys?: ReadonlyArray<string>
}

/**
 * Pins the part of the fixed body every error shares, so a field that appears
 * or vanishes fails in one place for both helpers below.
 */
const expectFixedErrorBody = async (
  response: Response,
  status: number,
  code: string,
  extraKeys?: ReadonlyArray<string>
): Promise<WireErrorBody> => {
  expect(response.status).toBe(status)
  const body = Schema.decodeUnknownSync(WireErrorBody)(await response.json())
  expect(body.error.code).toBe(code)
  expect(body.error.doc_url).toBe(`${ERRORS_DOC_URL}#${code}`)
  expect(body.error.trace_id).toEqual(expect.any(String))
  expect(Object.keys(body.error).sort()).toEqual([...baseErrorKeys, ...(extraKeys ?? [])].sort())
  return body
}

/** Pins the whole fixed body, so a field that appears or vanishes fails here. */
export const expectErrorBody = async (response: Response, expected: ExpectedErrorBody): Promise<WireErrorBody> => {
  const body = await expectFixedErrorBody(response, expected.status, expected.code, expected.extraKeys)
  expect(body.error).toMatchObject({
    type: expected.type,
    message: expected.message,
    retryable: expected.retryable
  })
  return body
}

/**
 * Pins status, code and the whole fixed body for a call site that only knows
 * those two. The exact type and message per code are pinned in
 * `wire-errors.test.ts`; repeating them here would restate the taxonomy.
 */
export const expectErrorCode = (response: Response, status: number, code: string): Promise<WireErrorBody> =>
  expectFixedErrorBody(response, status, code)

export const eventsOf = async (intentId: string): Promise<ReadonlyArray<string>> => {
  const rows = await env.DB.prepare(
    "SELECT tag FROM payment_events WHERE intent_id = ? ORDER BY sequence ASC"
  )
    .bind(intentId)
    .all<{ tag: string }>()
  return rows.results.map((row) => row.tag)
}

export const ledgerNet = async (account: string): Promise<bigint> => {
  const row = await env.DB.prepare(
    `SELECT CAST(COALESCE(SUM(CASE WHEN direction = 'credit' THEN CAST(amount_minor AS INTEGER) ELSE -CAST(amount_minor AS INTEGER) END), 0) AS TEXT) AS net
     FROM ledger_entries WHERE account = ?`
  )
    .bind(account)
    .first<{ net: string }>()
  return BigInt(row?.net ?? "0")
}
