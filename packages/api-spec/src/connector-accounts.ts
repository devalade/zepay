import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { ConnectorAccountId, FeeSchedule, Timestamp } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import {
  ConnectorAccountInUseError,
  connectorCheckErrors,
  MerchantNotFoundError,
  requestErrors,
  ValidationFailedError,
  writeErrors
} from "./errors.ts"
import { ConnectorName, IdempotentHeaders, pageOf } from "./wire.ts"

export const ConnectorAccountStatus = Schema.Literals(["enabled", "disabled"])

export type ConnectorAccountStatus = typeof ConnectorAccountStatus.Type

export const ConnectorAccount = Schema.Struct({
  id: ConnectorAccountId,
  connector: ConnectorName,
  label: Schema.optionalKey(Schema.String),
  status: ConnectorAccountStatus,
  feeSchedule: Schema.optionalKey(FeeSchedule),
  /** Whether its keys belong to the provider's sandbox. Absent when the provider has none. */
  sandbox: Schema.optionalKey(Schema.Boolean),
  createdAt: Timestamp,
  updatedAt: Timestamp
})

export type ConnectorAccount = typeof ConnectorAccount.Type

export const ConnectorAccountPage = pageOf(ConnectorAccount)

export const ConnectorAccountCreateRequest = Schema.Struct({
  /**
   * An id chosen by the caller, so the account's webhook address can be shown
   * before the account exists. Zepay makes one when absent.
   */
  id: Schema.optionalKey(ConnectorAccountId),
  connector: ConnectorName,
  label: Schema.optionalKey(Schema.String),
  credentials: Schema.Record(Schema.String, Schema.String),
  enabled: Schema.optionalKey(Schema.Boolean)
})

export type ConnectorAccountCreateRequest = typeof ConnectorAccountCreateRequest.Type

export const ConnectorAccountUpdateRequest = Schema.Struct({
  label: Schema.optionalKey(Schema.String),
  /** Only the fields to change. The others stay; an empty value removes an optional one. */
  credentials: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  status: Schema.optionalKey(ConnectorAccountStatus),
  feeSchedule: Schema.optionalKey(FeeSchedule)
})

export type ConnectorAccountUpdateRequest = typeof ConnectorAccountUpdateRequest.Type

export const ConnectorAccountTestResult = Schema.Struct({
  /** False when the provider refused the keys. */
  ok: Schema.Boolean,
  /** False when the provider offers no way to check keys, so `ok` says nothing about them. */
  checked: Schema.Boolean,
  connector: ConnectorName,
  latencyMs: Schema.Int
})

export type ConnectorAccountTestResult = typeof ConnectorAccountTestResult.Type

export const ConnectorAccountParams = Schema.Struct({ id: ConnectorAccountId })

export const ConnectorAccountsGroup = HttpApiGroup.make("connectorAccounts")
  .add(
    HttpApiEndpoint.get("list", "/connector_accounts", {
      success: ConnectorAccountPage,
      error: requestErrors
    }),
    HttpApiEndpoint.post("create", "/connector_accounts", {
      headers: IdempotentHeaders,
      payload: ConnectorAccountCreateRequest.pipe(HttpApiSchema.asJson()),
      success: ConnectorAccount.pipe(HttpApiSchema.status(201)),
      error: [MerchantNotFoundError, ...connectorCheckErrors, ...writeErrors]
    }),
    HttpApiEndpoint.patch("update", "/connector_accounts/:id", {
      params: ConnectorAccountParams,
      headers: IdempotentHeaders,
      payload: ConnectorAccountUpdateRequest.pipe(HttpApiSchema.asJson()),
      success: ConnectorAccount,
      error: [...connectorCheckErrors, ...writeErrors]
    }),
    HttpApiEndpoint.delete("remove", "/connector_accounts/:id", {
      params: ConnectorAccountParams,
      headers: IdempotentHeaders,
      success: ConnectorAccount,
      error: [ConnectorAccountInUseError, ...writeErrors]
    }),
    HttpApiEndpoint.post("test", "/connector_accounts/:id/test", {
      params: ConnectorAccountParams,
      headers: IdempotentHeaders,
      success: ConnectorAccountTestResult,
      error: [
        ...connectorCheckErrors,
        MerchantNotFoundError,
        ValidationFailedError,
        ...requestErrors
      ]
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
