import { Effect } from "effect"
import { changes, first, statement } from "./d1.ts"

export interface CheckoutRow {
  readonly id: string
  readonly merchant_id: string
  readonly product_id: string
  readonly price_id: string | null
  readonly user_id: string
  readonly email: string | null
  readonly return_url: string | null
  readonly key_mode: string
  readonly idempotency_key: string
  readonly request_hash: string
  readonly created_at: string
  readonly expires_at: string
}

export const findCheckout = (db: D1Database, id: string): Effect.Effect<CheckoutRow | undefined> =>
  first<CheckoutRow>("checkouts.byId", () =>
    statement(db, "SELECT * FROM checkouts WHERE id = ?", id).all<CheckoutRow>()
  )

export const findCheckoutByKey = (
  db: D1Database,
  merchantId: string,
  idempotencyKey: string
): Effect.Effect<CheckoutRow | undefined> =>
  first<CheckoutRow>("checkouts.byKey", () =>
    statement(
      db,
      "SELECT * FROM checkouts WHERE merchant_id = ? AND idempotency_key = ?",
      merchantId,
      idempotencyKey
    ).all<CheckoutRow>()
  )

/** False when the idempotency key already made a checkout. */
export const insertCheckout = (db: D1Database, row: CheckoutRow): Effect.Effect<boolean> =>
  Effect.map(
    changes("checkouts.insert", () =>
      statement(
        db,
        `INSERT INTO checkouts (id, merchant_id, product_id, price_id, user_id, email, return_url, key_mode, idempotency_key, request_hash, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (merchant_id, idempotency_key) DO NOTHING`,
        row.id,
        row.merchant_id,
        row.product_id,
        row.price_id,
        row.user_id,
        row.email,
        row.return_url,
        row.key_mode,
        row.idempotency_key,
        row.request_hash,
        row.created_at,
        row.expires_at
      ).run()
    ),
    (touched) => touched === 1
  )
