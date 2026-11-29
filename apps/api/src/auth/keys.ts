import { Effect, Predicate, Schema } from "effect"
import type { ApiKeyId, MerchantId, Timestamp } from "@zepay/domain"
import { MerchantId as MerchantIdSchema } from "@zepay/domain"
import { findKeyByHash } from "../db/merchants.ts"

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

export const apiKeyOf = (kind: ApiKeyKind, environment: "test" | "live", at: Timestamp, id: ApiKeyId) => {
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  const body = Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
  const plaintext = `${keyPrefixes[kind]}${environment}_${body}`
  return { id, plaintext, prefix: keyPrefixOf(plaintext), kind, at }
}

export const looksLikeKey = (kind: ApiKeyKind, plaintext: string): boolean =>
  plaintext.startsWith(keyPrefixes[kind]) && plaintext.length > keyPrefixes[kind].length

export const merchantForKey = (
  db: D1Database,
  kind: ApiKeyKind,
  plaintext: string
): Effect.Effect<MerchantId | undefined> =>
  Effect.gen(function* () {
    if (!looksLikeKey(kind, plaintext)) {
      return undefined
    }
    const keyHash = yield* hashApiKey(plaintext)
    const row = yield* findKeyByHash(db, keyHash)
    if (row === undefined || row.kind !== kind) {
      return undefined
    }
    return yield* Schema.decodeUnknownEffect(MerchantIdSchema)(row.merchant_id).pipe(
      Effect.catch(() => Effect.succeed(undefined))
    )
  })

export const isPresent = (value: string | null | undefined): value is string =>
  Predicate.isString(value) && value.length > 0
