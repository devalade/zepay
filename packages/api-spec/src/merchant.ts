import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { MerchantId } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { MerchantNotFoundError, requestErrors } from "./errors.ts"
import { ApiKeyMode } from "./wire.ts"

export const MerchantCountry = Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/))

export type MerchantCountry = typeof MerchantCountry.Type

export const MerchantProfile = Schema.Struct({
  id: MerchantId,
  name: Schema.String,
  country: MerchantCountry,
  mode: ApiKeyMode
})

export type MerchantProfile = typeof MerchantProfile.Type

export const MerchantGroup = HttpApiGroup.make("merchant")
  .add(
    HttpApiEndpoint.get("get", "/merchant", {
      success: MerchantProfile,
      error: [MerchantNotFoundError, ...requestErrors]
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
