import { Effect } from "effect"
import type { ApiKeyId, MerchantId } from "@zepay/domain"
import { all, first, run, statement } from "./d1.ts"

export interface MerchantRow {
  readonly id: string
  readonly name: string
  readonly email: string | null
  readonly country: string
  readonly status: string
  readonly created_at: string
  readonly updated_at: string
  readonly named_at: string | null
}

export interface ApiKeyRow {
  readonly id: string
  readonly merchant_id: string
  readonly kind: string
  readonly mode: string
  readonly key_hash: string
  readonly prefix: string
  readonly status: string
  readonly created_at: string
}

export const findKeyByHash = (db: D1Database, keyHash: string): Effect.Effect<ApiKeyRow | undefined> =>
  first<ApiKeyRow>("api_keys.byHash", () =>
    statement(db, "SELECT * FROM api_keys WHERE key_hash = ? AND status = 'active'", keyHash).all<ApiKeyRow>()
  )

/**
 * A seller's public payment page takes live money only once the platform
 * operator has issued a live secret key. Without one it runs in test mode, so
 * the simulator stays reachable.
 */
export const hasLiveSecretKey = (db: D1Database, merchantId: MerchantId): Effect.Effect<boolean> =>
  Effect.map(
    first<{ readonly id: string }>("api_keys.liveSecret", () =>
      statement(
        db,
        "SELECT id FROM api_keys WHERE merchant_id = ? AND kind = 'secret' AND mode = 'live' AND status = 'active' LIMIT 1",
        merchantId
      ).all<{ readonly id: string }>()
    ),
    (row) => row !== undefined
  )

export const findMerchant = (db: D1Database, id: MerchantId): Effect.Effect<MerchantRow | undefined> =>
  first<MerchantRow>("merchants.byId", () =>
    statement(db, "SELECT * FROM merchants WHERE id = ?", id).all<MerchantRow>()
  )

export const renameMerchant = (db: D1Database, id: MerchantId, name: string, at: string): Effect.Effect<void> =>
  run("merchants.rename", () =>
    statement(db, "UPDATE merchants SET name = ?, named_at = ?, updated_at = ? WHERE id = ?", name, at, at, id).run()
  )

export const findMerchantByEmail = (db: D1Database, email: string): Effect.Effect<MerchantRow | undefined> =>
  first<MerchantRow>("merchants.byEmail", () =>
    statement(db, "SELECT * FROM merchants WHERE email = ? ORDER BY created_at ASC LIMIT 1", email).all<MerchantRow>()
  )

export const listMerchants = (
  db: D1Database,
  limit: number,
  cursor: string | undefined
): Effect.Effect<ReadonlyArray<MerchantRow>> =>
  all<MerchantRow>("merchants.list", () =>
    (cursor === undefined
      ? statement(db, "SELECT * FROM merchants ORDER BY id DESC LIMIT ?", limit)
      : statement(db, "SELECT * FROM merchants WHERE id < ? ORDER BY id DESC LIMIT ?", cursor, limit)
    ).all<MerchantRow>()
  )

export const insertMerchant = (
  db: D1Database,
  merchant: {
    readonly id: MerchantId
    readonly name: string
    readonly email: string | undefined
    readonly country: string
    readonly at: string
    /** Whether someone chose the name, rather than it being read off the email. */
    readonly named: boolean
  }
): Effect.Effect<void> =>
  run("merchants.insert", () =>
    statement(
      db,
      "INSERT INTO merchants (id, name, email, country, status, created_at, updated_at, named_at) VALUES (?, ?, ?, ?, 'active', ?, ?, ?)",
      merchant.id,
      merchant.name,
      merchant.email ?? null,
      merchant.country,
      merchant.at,
      merchant.at,
      merchant.named ? merchant.at : null
    ).run()
  )

export const insertApiKey = (
  db: D1Database,
  key: {
    readonly id: ApiKeyId
    readonly merchantId: MerchantId
    readonly kind: "secret" | "publishable"
    readonly mode: "test" | "live"
    readonly keyHash: string
    readonly prefix: string
    readonly at: string
  }
): Effect.Effect<void> =>
  run("api_keys.insert", () =>
    statement(
      db,
      "INSERT INTO api_keys (id, merchant_id, kind, mode, key_hash, prefix, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?)",
      key.id,
      key.merchantId,
      key.kind,
      key.mode,
      key.keyHash,
      key.prefix,
      key.at
    ).run()
  )

export const listApiKeys = (
  db: D1Database,
  merchantId: MerchantId,
  limit: number,
  cursor: string | undefined
): Effect.Effect<ReadonlyArray<ApiKeyRow>> =>
  all<ApiKeyRow>("api_keys.byMerchant", () =>
    (cursor === undefined
      ? statement(
          db,
          "SELECT * FROM api_keys WHERE merchant_id = ? ORDER BY id DESC LIMIT ?",
          merchantId,
          limit
        )
      : statement(
          db,
          "SELECT * FROM api_keys WHERE merchant_id = ? AND id < ? ORDER BY id DESC LIMIT ?",
          merchantId,
          cursor,
          limit
        )
    ).all<ApiKeyRow>()
  )

export const findApiKey = (db: D1Database, id: ApiKeyId): Effect.Effect<ApiKeyRow | undefined> =>
  first<ApiKeyRow>("api_keys.byId", () =>
    statement(db, "SELECT * FROM api_keys WHERE id = ?", id).all<ApiKeyRow>()
  )

export const revokeApiKey = (db: D1Database, id: ApiKeyId): Effect.Effect<void> =>
  run("api_keys.revoke", () =>
    statement(db, "UPDATE api_keys SET status = 'revoked' WHERE id = ?", id).run()
  )
