import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { ApiKeyId, MerchantId, Timestamp } from "@zepay/domain"
import { OperatorAuth } from "./auth.ts"
import { MerchantNotFoundError, requestErrors, ValidationFailedError } from "./errors.ts"
import { ApiKeyMode, ApiKeyStatus, IdempotentHeaders, cursorFields, pageOf } from "./wire.ts"

export const AdminCountry = Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/))

export type AdminCountry = typeof AdminCountry.Type

export const AdminMerchant = Schema.Struct({
  id: MerchantId,
  name: Schema.String,
  email: Schema.optionalKey(Schema.String),
  country: AdminCountry,
  status: Schema.String,
  createdAt: Timestamp,
  updatedAt: Timestamp
})

export type AdminMerchant = typeof AdminMerchant.Type

export const AdminMerchantPage = pageOf(AdminMerchant)

export type AdminMerchantPage = typeof AdminMerchantPage.Type

export const AdminMerchantCreateRequest = Schema.Struct({
  name: Schema.NonEmptyString,
  email: Schema.optionalKey(Schema.String),
  country: AdminCountry
})

export type AdminMerchantCreateRequest = typeof AdminMerchantCreateRequest.Type

export const AdminApiKeyKind = Schema.Literals(["secret", "publishable"])

export type AdminApiKeyKind = typeof AdminApiKeyKind.Type

export const AdminApiKey = Schema.Struct({
  id: ApiKeyId,
  kind: AdminApiKeyKind,
  mode: ApiKeyMode,
  prefix: Schema.String,
  status: ApiKeyStatus,
  createdAt: Timestamp
})

export type AdminApiKey = typeof AdminApiKey.Type

export const AdminApiKeyPage = pageOf(AdminApiKey)

export type AdminApiKeyPage = typeof AdminApiKeyPage.Type

export const AdminApiKeyCreateRequest = Schema.Struct({
  kind: AdminApiKeyKind,
  mode: ApiKeyMode
})

export type AdminApiKeyCreateRequest = typeof AdminApiKeyCreateRequest.Type

export const AdminApiKeyCreated = Schema.Struct({
  id: ApiKeyId,
  kind: AdminApiKeyKind,
  mode: ApiKeyMode,
  prefix: Schema.String,
  status: ApiKeyStatus,
  createdAt: Timestamp,
  plaintext: Schema.String
})

export type AdminApiKeyCreated = typeof AdminApiKeyCreated.Type

export const AdminLiveKeys = Schema.Struct({
  merchantId: MerchantId,
  secretKey: Schema.String,
  publishableKey: Schema.String
})

export type AdminLiveKeys = typeof AdminLiveKeys.Type

export const AdminMerchantParams = Schema.Struct({ id: MerchantId })

export const AdminKeyParams = Schema.Struct({ id: ApiKeyId })

export const AdminMerchantListQuery = Schema.Struct(cursorFields)

export type AdminMerchantListQuery = typeof AdminMerchantListQuery.Type

export const AdminKeyListQuery = Schema.Struct(cursorFields)

export type AdminKeyListQuery = typeof AdminKeyListQuery.Type

export const AdminGroup = HttpApiGroup.make("admin")
  .add(
    HttpApiEndpoint.post("createMerchant", "/merchants", {
      headers: IdempotentHeaders,
      payload: AdminMerchantCreateRequest.pipe(HttpApiSchema.asJson()),
      success: AdminMerchant.pipe(HttpApiSchema.status(201)),
      error: [ValidationFailedError, ...requestErrors]
    }),
    HttpApiEndpoint.get("listMerchants", "/merchants", {
      query: AdminMerchantListQuery,
      success: AdminMerchantPage,
      error: requestErrors
    }),
    HttpApiEndpoint.get("getMerchant", "/merchants/:id", {
      params: AdminMerchantParams,
      success: AdminMerchant,
      error: [MerchantNotFoundError, ...requestErrors]
    }),
    HttpApiEndpoint.post("createKey", "/merchants/:id/keys", {
      params: AdminMerchantParams,
      headers: IdempotentHeaders,
      payload: AdminApiKeyCreateRequest.pipe(HttpApiSchema.asJson()),
      success: AdminApiKeyCreated.pipe(HttpApiSchema.status(201)),
      error: [ValidationFailedError, MerchantNotFoundError, ...requestErrors]
    }),
    HttpApiEndpoint.post("enableLive", "/merchants/:id/live-keys", {
      params: AdminMerchantParams,
      headers: IdempotentHeaders,
      success: AdminLiveKeys.pipe(HttpApiSchema.status(201)),
      error: [MerchantNotFoundError, ...requestErrors]
    }),
    HttpApiEndpoint.get("listKeys", "/merchants/:id/keys", {
      params: AdminMerchantParams,
      query: AdminKeyListQuery,
      success: AdminApiKeyPage,
      error: [MerchantNotFoundError, ...requestErrors]
    }),
    HttpApiEndpoint.post("revokeKey", "/keys/:id/revoke", {
      params: AdminKeyParams,
      headers: IdempotentHeaders,
      success: AdminApiKey,
      error: [ValidationFailedError, ...requestErrors]
    })
  )
  .prefix("/admin/v1")
  .middleware(OperatorAuth)
