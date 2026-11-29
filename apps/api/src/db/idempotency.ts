import type { Effect } from "effect"
import type { MerchantId } from "@zepay/domain"
import { first, run, statement } from "./d1.ts"

export interface IdempotencyRow {
  readonly merchant_id: string
  readonly key: string
  readonly request_hash: string
  readonly payment_id: string
  readonly status_code: number
  readonly response_json: string
  readonly created_at: string
}

export const findIdempotency = (
  db: D1Database,
  merchantId: MerchantId,
  key: string
): Effect.Effect<IdempotencyRow | undefined> =>
  first<IdempotencyRow>("idempotency_keys.byKey", () =>
    statement(
      db,
      "SELECT * FROM idempotency_keys WHERE merchant_id = ? AND key = ?",
      merchantId,
      key
    ).all<IdempotencyRow>()
  )

export const saveIdempotency = (
  db: D1Database,
  row: IdempotencyRow
): Effect.Effect<void> =>
  run("idempotency_keys.insert", () =>
    statement(
      db,
      `INSERT INTO idempotency_keys (merchant_id, key, request_hash, payment_id, status_code, response_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (merchant_id, key) DO NOTHING`,
      row.merchant_id,
      row.key,
      row.request_hash,
      row.payment_id,
      row.status_code,
      row.response_json,
      row.created_at
    ).run()
  )
