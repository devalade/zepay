import type { Effect } from "effect"
import type { ApiKeyId, MerchantId, Timestamp } from "@zepay/domain"
import { all, first, run, statement } from "./d1.ts"

export interface MerchantRow {
  readonly id: string
  readonly name: string
  readonly email: string | null
  readonly country: string
  readonly status: string
  readonly created_at: string
  readonly updated_at: string
}

export interface ApiKeyRow {
  readonly id: string
  readonly merchant_id: string
  readonly kind: string
  readonly key_hash: string
  readonly prefix: string
  readonly status: string
  readonly created_at: string
}

export const findKeyByHash = (db: D1Database, keyHash: string): Effect.Effect<ApiKeyRow | undefined> =>
  first<ApiKeyRow>("api_keys.byHash", () =>
    statement(db, "SELECT * FROM api_keys WHERE key_hash = ? AND status = 'active'", keyHash).all<ApiKeyRow>()
  )

export const findMerchant = (db: D1Database, id: MerchantId): Effect.Effect<MerchantRow | undefined> =>
  first<MerchantRow>("merchants.byId", () =>
    statement(db, "SELECT * FROM merchants WHERE id = ?", id).all<MerchantRow>()
  )

export const insertMerchant = (
  db: D1Database,
  merchant: {
    readonly id: MerchantId
    readonly name: string
    readonly email?: string
    readonly country?: string
    readonly at: Timestamp
  }
): Effect.Effect<void> =>
  run("merchants.insert", () =>
    statement(
      db,
      "INSERT INTO merchants (id, name, email, country, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)",
      merchant.id,
      merchant.name,
      merchant.email ?? null,
      merchant.country ?? "NG",
      merchant.at,
      merchant.at
    ).run()
  )

export const insertApiKey = (
  db: D1Database,
  key: {
    readonly id: ApiKeyId
    readonly merchantId: MerchantId
    readonly kind: "secret" | "publishable"
    readonly keyHash: string
    readonly prefix: string
    readonly at: Timestamp
  }
): Effect.Effect<void> =>
  run("api_keys.insert", () =>
    statement(
      db,
      "INSERT INTO api_keys (id, merchant_id, kind, key_hash, prefix, status, created_at) VALUES (?, ?, ?, ?, ?, 'active', ?)",
      key.id,
      key.merchantId,
      key.kind,
      key.keyHash,
      key.prefix,
      key.at
    ).run()
  )

export const listApiKeys = (db: D1Database, merchantId: MerchantId): Effect.Effect<ReadonlyArray<ApiKeyRow>> =>
  all<ApiKeyRow>("api_keys.byMerchant", () =>
    statement(db, "SELECT * FROM api_keys WHERE merchant_id = ? ORDER BY created_at", merchantId).all<ApiKeyRow>()
  )
