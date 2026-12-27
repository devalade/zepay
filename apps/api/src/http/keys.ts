import { Effect, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentMerchant, ZepayApi } from "@zepay/api-spec"
import { ApiKeyId as ApiKeyIdSchema, ValidationFailed } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { mintKey, wireKeyOf } from "../auth/keys.ts"
import { findApiKey, listApiKeys, revokeApiKey } from "../db/merchants.ts"
import { nowIso } from "../time.ts"
import { tellSecurity } from "../telemetry/security.ts"
import { run } from "./payments.ts"

const decodeApiKeyId = Schema.decodeUnknownSync(ApiKeyIdSchema)

const keyNotFound = () =>
  new ValidationFailed({ issues: [{ path: ["id"], message: "api key was not found" }] })

export const SellerKeysLive = HttpApiBuilder.group(ZepayApi, "apiKeys", (handlers) =>
  handlers
    .handle("list", ({ query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const limit = query.limit ?? 50
          const rows = yield* listApiKeys(env.DB, merchantId, limit + 1, query.cursor)
          const visible = rows.slice(0, limit)
          const last = visible.at(-1)
          return rows.length > limit && last !== undefined
            ? { data: visible.map(wireKeyOf), hasMore: true, nextCursor: last.id }
            : { data: visible.map(wireKeyOf), hasMore: false }
        })
      )
    )
    .handle("create", ({ payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const minted = yield* mintKey(env.DB, merchantId, payload.kind, "test", yield* nowIso)
          tellSecurity(env, { what: "key_created", severity: "info", body: `A seller made a ${minted.kind} ${minted.mode} key`, merchantId })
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
    .handle("revoke", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const existing = yield* findApiKey(env.DB, decodeApiKeyId(params.id))
          if (existing === undefined || existing.merchant_id !== merchantId) {
            return yield* Effect.fail(keyNotFound())
          }
          yield* revokeApiKey(env.DB, decodeApiKeyId(existing.id))
          tellSecurity(env, {
            what: "key_revoked",
            severity: "info",
            body: `A seller ended a ${existing.kind} ${existing.mode} key`,
            merchantId,
            alert: existing.mode === "live"
          })
          return wireKeyOf({ ...existing, status: "revoked" })
        })
      )
    )
)
