import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { ApiKeyId, Timestamp } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { ValidationFailedError, requestErrors } from "./errors.ts"
import { ApiKeyMode, ApiKeyStatus, IdempotentHeaders, cursorFields, pageOf } from "./wire.ts"

export const SellerApiKeyKind = Schema.Literals(["secret", "publishable"])

export type SellerApiKeyKind = typeof SellerApiKeyKind.Type

export const SellerApiKey = Schema.Struct({
  id: ApiKeyId,
  kind: SellerApiKeyKind,
  mode: ApiKeyMode,
  prefix: Schema.String,
  status: ApiKeyStatus,
  createdAt: Timestamp
})

export type SellerApiKey = typeof SellerApiKey.Type

export const SellerApiKeyPage = pageOf(SellerApiKey)

export type SellerApiKeyPage = typeof SellerApiKeyPage.Type

/**
 * A seller mints test keys only. Live keys are issued by the platform operator,
 * so the request carries no mode.
 */
export const SellerApiKeyCreateRequest = Schema.Struct({ kind: SellerApiKeyKind })

export type SellerApiKeyCreateRequest = typeof SellerApiKeyCreateRequest.Type

export const SellerApiKeyCreated = Schema.Struct({
  id: ApiKeyId,
  kind: SellerApiKeyKind,
  mode: ApiKeyMode,
  prefix: Schema.String,
  status: ApiKeyStatus,
  createdAt: Timestamp,
  plaintext: Schema.String
})

export type SellerApiKeyCreated = typeof SellerApiKeyCreated.Type

export const SellerApiKeyParams = Schema.Struct({ id: ApiKeyId })

export const SellerApiKeyListQuery = Schema.Struct(cursorFields)

export type SellerApiKeyListQuery = typeof SellerApiKeyListQuery.Type

export const SellerKeysGroup = HttpApiGroup.make("apiKeys")
  .add(
    HttpApiEndpoint.get("list", "/keys", {
      query: SellerApiKeyListQuery,
      success: SellerApiKeyPage,
      error: requestErrors
    }),
    HttpApiEndpoint.post("create", "/keys", {
      headers: IdempotentHeaders,
      payload: SellerApiKeyCreateRequest.pipe(HttpApiSchema.asJson()),
      success: SellerApiKeyCreated.pipe(HttpApiSchema.status(201)),
      error: [ValidationFailedError, ...requestErrors]
    }),
    HttpApiEndpoint.post("revoke", "/keys/:id/revoke", {
      params: SellerApiKeyParams,
      headers: IdempotentHeaders,
      success: SellerApiKey,
      error: [ValidationFailedError, ...requestErrors]
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
