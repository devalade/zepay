import { Effect } from "effect"
import { changes, first, statement } from "./d1.ts"

export interface CheckoutSessionRow {
  readonly id: string
  readonly merchant_id: string
  readonly payment_id: string
  readonly key_mode: string
  readonly idempotency_key: string
  readonly request_hash: string
  readonly created_at: string
  readonly expires_at: string
}

export const findCheckoutSession = (db: D1Database, id: string): Effect.Effect<CheckoutSessionRow | undefined> =>
  first<CheckoutSessionRow>("checkout_sessions.byId", () =>
    statement(db, "SELECT * FROM checkout_sessions WHERE id = ?", id).all<CheckoutSessionRow>()
  )

export const findCheckoutSessionByKey = (
  db: D1Database,
  merchantId: string,
  idempotencyKey: string
): Effect.Effect<CheckoutSessionRow | undefined> =>
  first<CheckoutSessionRow>("checkout_sessions.byKey", () =>
    statement(
      db,
      "SELECT * FROM checkout_sessions WHERE merchant_id = ? AND idempotency_key = ?",
      merchantId,
      idempotencyKey
    ).all<CheckoutSessionRow>()
  )

export type SessionInsert = "created" | "exists"

export const insertCheckoutSession = (
  db: D1Database,
  row: CheckoutSessionRow
): Effect.Effect<SessionInsert> =>
  Effect.map(
    changes("checkout_sessions.insert", () =>
      statement(
        db,
        `INSERT INTO checkout_sessions (id, merchant_id, payment_id, key_mode, idempotency_key, request_hash, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (merchant_id, idempotency_key) DO NOTHING`,
        row.id,
        row.merchant_id,
        row.payment_id,
        row.key_mode,
        row.idempotency_key,
        row.request_hash,
        row.created_at,
        row.expires_at
      ).run()
    ),
    (touched) => (touched === 1 ? "created" : "exists")
  )
