import { Effect, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { AdminApiKeyKind, AdminCountry, ApiKeyStatus, ApiKeyMode, ZepayApi } from "@zepay/api-spec"
import type { AdminApiKey as AdminApiKeyType, AdminMerchant as AdminMerchantType } from "@zepay/api-spec"
import {
  ApiKeyId as ApiKeyIdSchema,
  IdGenerator,
  MerchantId as MerchantIdSchema,
  MerchantNotFound,
  Timestamp as TimestampSchema,
  ValidationFailed
} from "@zepay/domain"
import type { MerchantId } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { apiKeyOf, hashApiKey } from "../auth/keys.ts"
import {
  findApiKey,
  findMerchant,
  insertApiKey,
  insertMerchant,
  listApiKeys,
  listMerchants,
  revokeApiKey
} from "../db/merchants.ts"
import type { ApiKeyRow, MerchantRow } from "../db/merchants.ts"
import { nowIso } from "../time.ts"
import { run } from "./payments.ts"

const decodeMerchantId = Schema.decodeUnknownSync(MerchantIdSchema)
const decodeApiKeyId = Schema.decodeUnknownSync(ApiKeyIdSchema)
const decodeTimestamp = Schema.decodeUnknownSync(TimestampSchema)
const decodeCountry = Schema.decodeUnknownSync(AdminCountry)
const decodeStatus = Schema.decodeUnknownSync(ApiKeyStatus)
const decodeKind = Schema.decodeUnknownSync(AdminApiKeyKind)
const decodeMode = Schema.decodeUnknownSync(ApiKeyMode)

const mintKey = (
  db: D1Database,
  merchantId: MerchantId,
  kind: "secret" | "publishable",
  mode: "test" | "live",
  at: string
) =>
  Effect.gen(function* () {
    const ids = yield* IdGenerator
    const minted = apiKeyOf(kind, mode, decodeTimestamp(at), yield* ids.apiKeyId())
    yield* insertApiKey(db, {
      id: minted.id,
      merchantId,
      kind: minted.kind,
      mode: minted.mode,
      keyHash: yield* hashApiKey(minted.plaintext),
      prefix: minted.prefix,
      at
    })
    return minted
  })

const merchantOf = (row: MerchantRow): AdminMerchantType => {
  const base: AdminMerchantType = {
    id: decodeMerchantId(row.id),
    name: row.name,
    country: decodeCountry(row.country),
    status: row.status,
    createdAt: decodeTimestamp(row.created_at),
    updatedAt: decodeTimestamp(row.updated_at)
  }
  return row.email === null ? base : { ...base, email: row.email }
}

const keyOf = (row: ApiKeyRow): AdminApiKeyType => ({
  id: decodeApiKeyId(row.id),
  kind: decodeKind(row.kind),
  mode: decodeMode(row.mode),
  prefix: row.prefix,
  status: decodeStatus(row.status),
  createdAt: decodeTimestamp(row.created_at)
})

const requireMerchant = (db: D1Database, id: MerchantId) =>
  Effect.gen(function* () {
    const merchant = yield* findMerchant(db, id)
    if (merchant === undefined) {
      return yield* Effect.fail(new MerchantNotFound())
    }
    return merchant
  })

const page = <A>(items: ReadonlyArray<A>, limit: number, cursor: (item: A) => string) => {
  const visible = items.slice(0, limit)
  const last = visible.at(-1)
  return items.length > limit && last !== undefined
    ? { data: visible, hasMore: true, nextCursor: cursor(last) }
    : { data: visible, hasMore: false }
}

const requireKey = (db: D1Database, id: string) =>
  Effect.gen(function* () {
    const key = yield* findApiKey(db, decodeApiKeyId(id))
    if (key === undefined) {
      return yield* Effect.fail(
        new ValidationFailed({ issues: [{ path: ["id"], message: "api key was not found" }] })
      )
    }
    return key
  })

export const AdminLive = HttpApiBuilder.group(ZepayApi, "admin", (handlers) =>
  handlers
    .handle("createMerchant", ({ payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const ids = yield* IdGenerator
          const at = yield* nowIso
          const row: MerchantRow = {
            id: yield* ids.merchantId(),
            name: payload.name,
            email: payload.email ?? null,
            country: payload.country,
            status: "active",
            created_at: at,
            updated_at: at
          }
          yield* insertMerchant(env.DB, {
            id: decodeMerchantId(row.id),
            name: row.name,
            email: row.email ?? undefined,
            country: row.country,
            at
          })
          return merchantOf(row)
        })
      )
    )
    .handle("listMerchants", ({ query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const limit = query.limit ?? 20
          const rows = yield* listMerchants(env.DB, limit + 1, query.cursor)
          return page(rows.map(merchantOf), limit, (merchant) => merchant.id)
        })
      )
    )
    .handle("getMerchant", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          return merchantOf(yield* requireMerchant(env.DB, params.id))
        })
      )
    )
    .handle("createKey", ({ params, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          yield* requireMerchant(env.DB, params.id)
          const at = yield* nowIso
          const minted = yield* mintKey(env.DB, params.id, payload.kind, payload.mode, at)
          return {
            id: minted.id,
            kind: minted.kind,
            mode: minted.mode,
            prefix: minted.prefix,
            status: "active" as const,
            createdAt: minted.at,
            plaintext: minted.plaintext
          }
        })
      )
    )
    .handle("enableLive", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          yield* requireMerchant(env.DB, params.id)
          const at = yield* nowIso
          const secret = yield* mintKey(env.DB, params.id, "secret", "live", at)
          const publishable = yield* mintKey(env.DB, params.id, "publishable", "live", at)
          return {
            merchantId: params.id,
            secretKey: secret.plaintext,
            publishableKey: publishable.plaintext
          }
        })
      )
    )
    .handle("listKeys", ({ params, query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          yield* requireMerchant(env.DB, params.id)
          const limit = query.limit ?? 20
          const rows = yield* listApiKeys(env.DB, params.id, limit + 1, query.cursor)
          return page(rows.map(keyOf), limit, (key) => key.id)
        })
      )
    )
    .handle("revokeKey", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const existing = yield* requireKey(env.DB, params.id)
          yield* revokeApiKey(env.DB, decodeApiKeyId(existing.id))
          return keyOf({ ...existing, status: "revoked" })
        })
      )
    )
)
