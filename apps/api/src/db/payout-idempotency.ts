import { Effect } from "effect"
import type { MerchantId } from "@zepay/domain"
import { changes, first, run, statement } from "./d1.ts"

export const payoutReservedStatusCode = 0

export interface PayoutIdempotencyRow {
  readonly merchant_id: string
  readonly key: string
  readonly request_hash: string
  readonly payout_id: string
  readonly status_code: number
  readonly response_json: string
  readonly created_at: string
}

export const findPayoutIdempotency = (
  db: D1Database,
  merchantId: MerchantId,
  key: string
): Effect.Effect<PayoutIdempotencyRow | undefined> =>
  first<PayoutIdempotencyRow>("payout_idempotency.byKey", () =>
    statement(
      db,
      "SELECT * FROM payout_idempotency WHERE merchant_id = ? AND key = ?",
      merchantId,
      key
    ).all<PayoutIdempotencyRow>()
  )

export const reservePayoutIdempotency = (
  db: D1Database,
  row: PayoutIdempotencyRow
): Effect.Effect<boolean> =>
  Effect.map(
    changes("payout_idempotency.reserve", () =>
      statement(
        db,
        `INSERT INTO payout_idempotency (merchant_id, key, request_hash, payout_id, status_code, response_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (merchant_id, key) DO NOTHING`,
        row.merchant_id,
        row.key,
        row.request_hash,
        row.payout_id,
        row.status_code,
        row.response_json,
        row.created_at
      ).run()
    ),
    (touched) => touched === 1
  )

export const completePayoutIdempotency = (
  db: D1Database,
  merchantId: MerchantId,
  key: string,
  statusCode: number,
  responseJson: string
): Effect.Effect<void> =>
  run("payout_idempotency.complete", () =>
    statement(
      db,
      "UPDATE payout_idempotency SET status_code = ?, response_json = ? WHERE merchant_id = ? AND key = ?",
      statusCode,
      responseJson,
      merchantId,
      key
    ).run()
  )
