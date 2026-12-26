import { Effect, Option, Schema } from "effect"
import type { ApiKeyId, MerchantId } from "@zepay/domain"
import { IdGenerator, MerchantId as MerchantIdSchema, Timestamp } from "@zepay/domain"
import { apiKeyOf, hashApiKey } from "./keys.ts"
import type { ApiKeyKind } from "./keys.ts"
import { findMerchantByEmail, insertApiKey, insertMerchant } from "../db/merchants.ts"
import { connectorOf } from "../connectors/registry.ts"
import { encodeCapabilities, insertAccount } from "../db/connector-accounts.ts"
import { sealCredentials } from "../sealing.ts"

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

/** So a new seller can pay their own page in test before connecting a provider. */
const addTestSimulator = (
  db: D1Database,
  vaultKey: Option.Option<string>,
  merchantId: MerchantId,
  at: string
): Effect.Effect<void, never, IdGenerator> =>
  Effect.gen(function* () {
    // Signing in still has to work where no account can be stored.
    if (Option.isNone(vaultKey)) {
      yield* Effect.logWarning("VAULT_KEY is not configured, so the new seller has no simulator account")
      return
    }
    const ids = yield* IdGenerator
    const connector = yield* connectorOf("simulator", {}).pipe(Effect.orDie)
    yield* insertAccount(db, {
      id: yield* ids.connectorAccountId(),
      merchant_id: merchantId,
      mode: "test",
      connector: "simulator",
      label: "Simulator",
      status: "enabled",
      credentials_sealed: yield* sealCredentials(vaultKey.value, {}),
      credentials_key_version: 1,
      capabilities_json: encodeCapabilities(connector.capabilities),
      fee_schedule_json: null,
      created_at: at,
      updated_at: at
    })
  })

export interface SellerSignUp {
  readonly merchantId: MerchantId
  readonly created: boolean
}

/**
 * The seller behind an email address, created the first time one of that
 * address's links is used. A new seller gets a test secret key and a test
 * publishable key at once, and a simulator account that only test payments use;
 * live keys stay with the platform operator.
 */
export const signUpSeller = (
  db: D1Database,
  email: string,
  country: string,
  at: string,
  vaultKey: Option.Option<string>
): Effect.Effect<SellerSignUp, never, IdGenerator> =>
  Effect.gen(function* () {
    const existing = yield* findMerchantByEmail(db, email)
    if (existing !== undefined) {
      return { merchantId: decodeMerchantId(existing.id), created: false }
    }
    const ids = yield* IdGenerator
    const merchantId = yield* ids.merchantId()
    yield* insertMerchant(db, { id: merchantId, name: sellerNameOf(email), email, country, at, named: false })
    yield* mintTestKey(db, merchantId, "secret", at)
    yield* mintTestKey(db, merchantId, "publishable", at)
    yield* addTestSimulator(db, vaultKey, merchantId, at)
    return { merchantId, created: true }
  })
