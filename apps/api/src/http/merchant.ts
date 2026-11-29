import { Effect, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentKeyMode, CurrentMerchant, MerchantCountry, ZepayApi } from "@zepay/api-spec"
import { MerchantNotFound } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { findMerchant } from "../db/merchants.ts"
import { run } from "./payments.ts"

export const MerchantLive = HttpApiBuilder.group(ZepayApi, "merchant", (handlers) =>
  handlers.handle("get", () =>
    run(
      Effect.gen(function* () {
        const env = yield* Bindings
        const merchantId = yield* CurrentMerchant
        const mode = yield* CurrentKeyMode
        const merchant = yield* findMerchant(env.DB, merchantId)
        if (merchant === undefined) {
          return yield* Effect.fail(new MerchantNotFound())
        }
        const country = yield* Schema.decodeUnknownEffect(MerchantCountry)(merchant.country).pipe(Effect.orDie)
        return { id: merchantId, name: merchant.name, country, mode }
      })
    )
  )
)
