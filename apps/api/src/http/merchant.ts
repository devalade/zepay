import { Effect, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentKeyMode, CurrentMerchant, MerchantCountry, ZepayApi } from "@zepay/api-spec"
import { MerchantNotFound, ValidationFailed } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { findMerchant, hasLiveSecretKey, renameMerchant } from "../db/merchants.ts"
import { nowIso } from "../time.ts"
import { run } from "./payments.ts"

const nameLimit = 60

const profileOf = Effect.gen(function* () {
  const env = yield* Bindings
  const merchantId = yield* CurrentMerchant
  const mode = yield* CurrentKeyMode
  const merchant = yield* findMerchant(env.DB, merchantId)
  if (merchant === undefined) {
    return yield* Effect.fail(new MerchantNotFound())
  }
  const country = yield* Schema.decodeUnknownEffect(MerchantCountry)(merchant.country).pipe(Effect.orDie)
    // Without an email there was no name to read off one.
  const named = merchant.email === null || merchant.named_at !== null
  return { id: merchantId, name: merchant.name, named, country, mode, live: yield* hasLiveSecretKey(env.DB, merchantId) }
})

export const MerchantLive = HttpApiBuilder.group(ZepayApi, "merchant", (handlers) =>
  handlers
    .handle("get", () => run(profileOf))
    .handle("update", ({ payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const name = payload.name.trim()
          if (name === "" || name.length > nameLimit) {
            return yield* Effect.fail(
              new ValidationFailed({ issues: [{ path: ["name"], message: `must be 1 to ${nameLimit} characters` }] })
            )
          }
          yield* renameMerchant(env.DB, merchantId, name, yield* nowIso)
          return yield* profileOf
        })
      )
    )
)
