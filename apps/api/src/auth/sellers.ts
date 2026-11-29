import { Effect, Schema } from "effect"
import type { ApiKeyId, MerchantId } from "@zepay/domain"
import { IdGenerator, MerchantId as MerchantIdSchema, Timestamp } from "@zepay/domain"
import { apiKeyOf, hashApiKey } from "./keys.ts"
import type { ApiKeyKind } from "./keys.ts"
import { findMerchantByEmail, insertApiKey, insertMerchant } from "../db/merchants.ts"

const decodeTimestamp = Schema.decodeUnknownSync(Timestamp)
const decodeMerchantId = Schema.decodeUnknownSync(MerchantIdSchema)

const sellerNameOf = (email: string): string => {
  const local = email.slice(0, email.indexOf("@"))
  return local.length === 0 ? "Seller" : local
}

const mintTestKey = (
  db: D1Database,
  merchantId: MerchantId,
  kind: ApiKeyKind,
  at: string
): Effect.Effect<ApiKeyId, never, IdGenerator> =>
  Effect.gen(function* () {
    const ids = yield* IdGenerator
    const id = yield* ids.apiKeyId()
    const minted = apiKeyOf(kind, "test", decodeTimestamp(at), id)
    yield* insertApiKey(db, {
      id: minted.id,
      merchantId,
      kind: minted.kind,
      mode: minted.mode,
      keyHash: yield* hashApiKey(minted.plaintext),
      prefix: minted.prefix,
      at
    })
    return id
  })

export interface SellerSignUp {
  readonly merchantId: MerchantId
  readonly created: boolean
}

/**
 * The seller behind an email address, created the first time one of that
 * address's links is used. A new seller gets a test secret key and a test
 * publishable key at once; live keys stay with the platform operator.
 */
export const signUpSeller = (
  db: D1Database,
  email: string,
  country: string,
  at: string
): Effect.Effect<SellerSignUp, never, IdGenerator> =>
  Effect.gen(function* () {
    const existing = yield* findMerchantByEmail(db, email)
    if (existing !== undefined) {
      return { merchantId: decodeMerchantId(existing.id), created: false }
    }
    const ids = yield* IdGenerator
    const merchantId = yield* ids.merchantId()
    yield* insertMerchant(db, { id: merchantId, name: sellerNameOf(email), email, country, at })
    yield* mintTestKey(db, merchantId, "secret", at)
    yield* mintTestKey(db, merchantId, "publishable", at)
    return { merchantId, created: true }
  })
