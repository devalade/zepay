import { Effect } from "effect"
import type { MerchantId } from "@zepay/domain"
import { changes, first, run, statement } from "./d1.ts"

/**
 * A reserved key has no stored response yet. An HTTP status is never 0, so the
 * status column doubles as the reservation marker without a second column.
 */
export const reservedStatusCode = 0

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

/**
 * Claims the key before the request does anything else. Returns `false` when a
 * concurrent request already holds it, which is the only way two duplicates can
 * learn about each other before either reaches a connector.
 */
export const reserveIdempotency = (db: D1Database, row: IdempotencyRow): Effect.Effect<boolean> =>
  Effect.map(
    changes("idempotency_keys.reserve", () =>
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
    ),
    (touched) => touched === 1
  )

export const completeIdempotency = (
  db: D1Database,
  merchantId: MerchantId,
  key: string,
  statusCode: number,
  responseJson: string
): Effect.Effect<void> =>
  run("idempotency_keys.complete", () =>
    statement(
      db,
      "UPDATE idempotency_keys SET status_code = ?, response_json = ? WHERE merchant_id = ? AND key = ?",
      statusCode,
      responseJson,
      merchantId,
      key
    ).run()
  )
