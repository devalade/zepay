import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { Schema } from "effect"
import { expect } from "vitest"
import { WireErrorBody } from "@zepay/api-spec"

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

export const seedMerchant = async (id: string, key: string): Promise<void> => {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO merchants (id, name, email, country, status, created_at, updated_at)
     VALUES (?, ?, NULL, 'NG', 'active', ?, ?)`
  )
    .bind(id, `Merchant ${id.slice(-4)}`, createdAt, createdAt)
    .run()
  await env.DB.prepare(
    `INSERT OR IGNORE INTO api_keys (id, merchant_id, kind, key_hash, prefix, status, created_at)
     VALUES (?, ?, 'secret', ?, ?, 'active', ?)`
  )
    .bind(`key_${id.slice(4)}`, id, await hashOf(key), key.slice(0, 12), createdAt)
    .run()
}

export const resetData = async (): Promise<void> => {
  for (const table of [
    "webhook_deliveries",
    "webhook_endpoints",
    "payment_references",
    "ledger_entries",
    "payment_events",
    "refunds",
    "payments",
    "routing_configs",
    "connector_accounts",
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

export const addSimulator = async (credentials: Record<string, string> = {}) => {
  const response = await post("/v1/connector_accounts", { connector: "simulator", credentials })
  expect(response.status).toBe(201)
  return Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await response.json())
}

export const cardPayment = (amount: string = "5000") => ({
  amount: { currency: "NGN", amount },
  paymentMethod: { _tag: "card", token: `tok_${"01ARZ3NDEKTSV4RRFFQ69G5FAV"}` },
  confirm: true
})

export const expectErrorCode = async (response: Response, status: number, code: string): Promise<void> => {
  expect(response.status).toBe(status)
  const body = Schema.decodeUnknownSync(WireErrorBody)(await response.json())
  expect(body.error.code).toBe(code)
  expect(body.error.trace_id).toEqual(expect.any(String))
  expect(body.error.doc_url).toContain(code)
  expect(typeof body.error.retryable).toBe("boolean")
}
