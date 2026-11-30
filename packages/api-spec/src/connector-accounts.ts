import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { ConnectorAccountId, FeeSchedule, Timestamp } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import {
  ConnectorAuthFailedError,
  ConnectorInvalidRequestError,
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
  createdAt: Timestamp,
  updatedAt: Timestamp
})

export type ConnectorAccount = typeof ConnectorAccount.Type

export const ConnectorAccountPage = pageOf(ConnectorAccount)

export const ConnectorAccountCreateRequest = Schema.Struct({
  connector: ConnectorName,
  label: Schema.optionalKey(Schema.String),
  credentials: Schema.Record(Schema.String, Schema.String),
  enabled: Schema.optionalKey(Schema.Boolean)
})

export type ConnectorAccountCreateRequest = typeof ConnectorAccountCreateRequest.Type

export const ConnectorAccountUpdateRequest = Schema.Struct({
  label: Schema.optionalKey(Schema.String),
  credentials: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  status: Schema.optionalKey(ConnectorAccountStatus),
  feeSchedule: Schema.optionalKey(FeeSchedule)
})

export type ConnectorAccountUpdateRequest = typeof ConnectorAccountUpdateRequest.Type

export const ConnectorAccountTestResult = Schema.Struct({
  ok: Schema.Boolean,
  connector: ConnectorName,
  latencyMs: Schema.Int,
  message: Schema.optionalKey(Schema.String)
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
      error: [MerchantNotFoundError, ...writeErrors]
    }),
    HttpApiEndpoint.patch("update", "/connector_accounts/:id", {
      params: ConnectorAccountParams,
      headers: IdempotentHeaders,
      payload: ConnectorAccountUpdateRequest.pipe(HttpApiSchema.asJson()),
      success: ConnectorAccount,
      error: writeErrors
    }),
    HttpApiEndpoint.post("test", "/connector_accounts/:id/test", {
      params: ConnectorAccountParams,
      headers: IdempotentHeaders,
      success: ConnectorAccountTestResult,
      error: [
        ConnectorAuthFailedError,
        ConnectorInvalidRequestError,
        MerchantNotFoundError,
        ValidationFailedError,
        ...requestErrors
      ]
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
