import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { Schema } from "effect"
import { expect } from "vitest"
import { PaymentIntent, Refund } from "@zepay/domain"
import type { PaymentId } from "@zepay/domain"
import { addSimulator, authHeaders, cardPayment, expectErrorCode, get, post } from "../fixtures.ts"

export const decodeIntent = Schema.decodeUnknownSync(PaymentIntent)
export const decodeRefund = Schema.decodeUnknownSync(Refund)

interface ConnectorAccountRecord {
  readonly id: string
  readonly merchant_id: string
  readonly connector: string
  readonly label: string | null
  readonly status: string
  readonly credentials_sealed: string
  readonly credentials_key_version: number
  readonly capabilities_json: string
  readonly created_at: string
  readonly updated_at: string
}

export const patch = (path: string, body: unknown): Promise<Response> =>
  SELF.fetch(`https://api.zepay.test${path}`, {
    method: "PATCH",
    headers: authHeaders(),
    body: JSON.stringify(body)
  })

export const manualPayment = async (amount: string = "5000"): Promise<PaymentIntent> => {
  const response = await post("/v1/payments", { ...cardPayment(amount), captureMode: "manual" })
  expect(response.status).toBe(201)
  return decodeIntent(await response.json())
}

export const automaticPayment = async (amount: string = "5000"): Promise<PaymentIntent> => {
  const response = await post("/v1/payments", cardPayment(amount))
  expect(response.status).toBe(201)
  return decodeIntent(await response.json())
}

export const intentOf = async (paymentId: PaymentId): Promise<PaymentIntent> => {
  const response = await get(`/v1/payments/${paymentId}`)
  expect(response.status).toBe(200)
  return decodeIntent(await response.json())
}

export const refundOf = async (refundId: string): Promise<Refund> => {
  const response = await get(`/v1/refunds/${refundId}`)
  expect(response.status).toBe(200)
  return decodeRefund(await response.json())
}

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

export const backdateProjection = async (paymentId: string): Promise<void> => {
  await env.DB.prepare("UPDATE payments SET updated_at = ? WHERE id = ?")
    .bind("2020-01-01T00:00:00.000Z", paymentId)
    .run()
}

/**
 * Records a refund the PSP never answered: the connector account is removed
 * before the refund call, so the payment records the refund and then dies on the
 * missing account. Restoring the row with its original stamp reuses the
 * isolate's cached simulator, world included, which is the only way to reach a
 * refund stranded in `pending` today.
 */
export const strandRefund = async (): Promise<{
  refundId: string
  payment: PaymentIntent
  accountId: string
}> => {
  const account = await addSimulator()
  const payment = await automaticPayment()
  const record = await env.DB.prepare("SELECT * FROM connector_accounts WHERE id = ?")
    .bind(account.id)
    .first<ConnectorAccountRecord>()
  expect(record).not.toBeNull()
  if (record === null) {
    return { refundId: "", payment, accountId: account.id }
  }
  await env.DB.prepare("DELETE FROM connector_accounts WHERE id = ?").bind(account.id).run()
  const stranded = await post("/v1/refunds", { paymentId: payment.id })
  await expectErrorCode(stranded, 500, "internal_error")
  const row = await env.DB.prepare(
    "SELECT id FROM refunds WHERE intent_id = ? AND state = 'pending'"
  )
    .bind(payment.id)
    .first<{ id: string }>()
  expect(row).not.toBeNull()
  await env.DB.prepare(
    `INSERT INTO connector_accounts
       (id, merchant_id, connector, label, status, credentials_sealed, credentials_key_version, capabilities_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      record.id,
      record.merchant_id,
      record.connector,
      record.label,
      record.status,
      record.credentials_sealed,
      record.credentials_key_version,
      record.capabilities_json,
      record.created_at,
      record.updated_at
    )
    .run()
  return { refundId: row?.id ?? "", payment, accountId: account.id }
}
