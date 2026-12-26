import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { MerchantId } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { MerchantNotFoundError, requestErrors, writeErrors } from "./errors.ts"
import { ApiKeyMode, IdempotentHeaders } from "./wire.ts"

export const MerchantCountry = Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/))

export type MerchantCountry = typeof MerchantCountry.Type

export const MerchantProfile = Schema.Struct({
  id: MerchantId,
  name: Schema.String,
  /** False while the business still has the name taken from its sign-up email. */
  named: Schema.Boolean,
  country: MerchantCountry,
  mode: ApiKeyMode,
  /** Whether Zepay has turned live on for this business. */
  live: Schema.Boolean
})

export type MerchantProfile = typeof MerchantProfile.Type

// The name is trimmed and must then be 1 to 60 characters.
export const MerchantUpdateRequest = Schema.Struct({
  name: Schema.String
})

export type MerchantUpdateRequest = typeof MerchantUpdateRequest.Type

export const MerchantGroup = HttpApiGroup.make("merchant")
  .add(
    HttpApiEndpoint.get("get", "/merchant", {
      success: MerchantProfile,
      error: [MerchantNotFoundError, ...requestErrors]
    }),
    HttpApiEndpoint.patch("update", "/merchant", {
      headers: IdempotentHeaders,
      payload: MerchantUpdateRequest.pipe(HttpApiSchema.asJson()),
      success: MerchantProfile,
      error: [MerchantNotFoundError, ...writeErrors]
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
