import { Effect, Predicate, Schema } from "effect"
import type { ApiKeyId, MerchantId, Timestamp } from "@zepay/domain"
import { ApiKeyId as ApiKeyIdSchema, IdGenerator, MerchantId as MerchantIdSchema, Timestamp as TimestampSchema } from "@zepay/domain"
import { ApiKeyMode, ApiKeyStatus } from "@zepay/api-spec"
import type { ApiKeyMode as ApiKeyModeType, SellerApiKey } from "@zepay/api-spec"
import { findKeyByHash, insertApiKey } from "../db/merchants.ts"
import type { ApiKeyRow } from "../db/merchants.ts"

export type ApiKeyKind = "secret" | "publishable"

const keyPrefixes = {
  secret: "sk_",
  publishable: "pk_"
} as const

export const hexOf = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")

export const hashApiKey = (plaintext: string): Effect.Effect<string> =>
  Effect.promise(async () => hexOf(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(plaintext))))

export const keyPrefixOf = (plaintext: string): string => plaintext.slice(0, 12)

export const apiKeyOf = (kind: ApiKeyKind, mode: ApiKeyModeType, at: Timestamp, id: ApiKeyId) => {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const body = Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
  const plaintext = `${keyPrefixes[kind]}${mode}_${body}`
  return { id, plaintext, prefix: keyPrefixOf(plaintext), kind, mode, at }
}

export const looksLikeKey = (kind: ApiKeyKind, plaintext: string): boolean =>
  plaintext.startsWith(keyPrefixes[kind]) && plaintext.length > keyPrefixes[kind].length

export interface MerchantKey {
  readonly merchantId: MerchantId
  readonly mode: ApiKeyModeType
}

export const merchantForKey = (
  db: D1Database,
  kind: ApiKeyKind,
  plaintext: string
): Effect.Effect<MerchantKey | undefined> =>
  Effect.gen(function* () {
    if (!looksLikeKey(kind, plaintext)) {
      return undefined
    }
    const keyHash = yield* hashApiKey(plaintext)
    const row = yield* findKeyByHash(db, keyHash)
    if (row === undefined || row.kind !== kind) {
      return undefined
    }
    const merchantId = yield* Schema.decodeUnknownEffect(MerchantIdSchema)(row.merchant_id).pipe(
      Effect.catch(() => Effect.succeed(undefined))
    )
    const mode = yield* Schema.decodeUnknownEffect(ApiKeyMode)(row.mode).pipe(
      Effect.catch(() => Effect.succeed(undefined))
    )
    if (merchantId === undefined || mode === undefined) {
      return undefined
    }
    return { merchantId, mode }
  })

export const isPresent = (value: string | null | undefined): value is string =>
  Predicate.isString(value) && value.length > 0

const decodeTimestamp = Schema.decodeUnknownSync(TimestampSchema)
const decodeApiKeyId = Schema.decodeUnknownSync(ApiKeyIdSchema)
const decodeKind = Schema.decodeUnknownSync(Schema.Literals(["secret", "publishable"]))
const decodeMode = Schema.decodeUnknownSync(ApiKeyMode)
const decodeStatus = Schema.decodeUnknownSync(ApiKeyStatus)

export const mintKey = (
  db: D1Database,
  merchantId: MerchantId,
  kind: ApiKeyKind,
  mode: ApiKeyModeType,
  at: string
): Effect.Effect<ReturnType<typeof apiKeyOf>, never, IdGenerator> =>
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

export const wireKeyOf = (row: ApiKeyRow): SellerApiKey => ({
  id: decodeApiKeyId(row.id),
  kind: decodeKind(row.kind),
  mode: decodeMode(row.mode),
  prefix: row.prefix,
  status: decodeStatus(row.status),
  createdAt: decodeTimestamp(row.created_at)
})
