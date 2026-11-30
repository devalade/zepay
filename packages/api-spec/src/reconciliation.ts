import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import {
  ConnectorAccountId,
  MismatchKind,
  MismatchState,
  ReconciliationMismatch,
  ReconciliationMismatchId,
  ReconciliationRun,
  ReconciliationRunState
} from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { reconciliationReadErrors, reconciliationWriteErrors } from "./errors.ts"
import { IdempotentHeaders, cursorFields, pageOf } from "./wire.ts"

/** A UTC day, which is the unit reconciliation reports on. */
export const ReconciliationDay = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u))

export type ReconciliationDay = typeof ReconciliationDay.Type

export { ReconciliationMismatch, ReconciliationRun }

export const ReconciliationRunPage = pageOf(ReconciliationRun)

export type ReconciliationRunPage = typeof ReconciliationRunPage.Type

export const ReconciliationMismatchPage = pageOf(ReconciliationMismatch)

export type ReconciliationMismatchPage = typeof ReconciliationMismatchPage.Type

export const ReconciliationMismatchCounts = Schema.Struct({
  all: Schema.Int,
  open: Schema.Int,
  resolved: Schema.Int
})

export type ReconciliationMismatchCounts = typeof ReconciliationMismatchCounts.Type

export const ReconciliationRunsQuery = Schema.Struct({
  ...cursorFields,
  date: Schema.optionalKey(ReconciliationDay),
  connectorAccountId: Schema.optionalKey(ConnectorAccountId),
  state: Schema.optionalKey(ReconciliationRunState)
})

export type ReconciliationRunsQuery = typeof ReconciliationRunsQuery.Type

export const ReconciliationRunRequest = Schema.Struct({
  date: ReconciliationDay,
  connectorAccountId: Schema.optionalKey(ConnectorAccountId)
})

export type ReconciliationRunRequest = typeof ReconciliationRunRequest.Type

export const ReconciliationRunsStarted = Schema.Struct({
  runs: Schema.NonEmptyArray(ReconciliationRun)
})

export type ReconciliationRunsStarted = typeof ReconciliationRunsStarted.Type

const MismatchFilter = {
  run: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isPattern(/^rcn_/u)))),
  kind: Schema.optionalKey(MismatchKind)
}

export const ReconciliationMismatchesQuery = Schema.Struct({
  ...cursorFields,
  ...MismatchFilter,
  state: Schema.optionalKey(MismatchState)
})

export type ReconciliationMismatchesQuery = typeof ReconciliationMismatchesQuery.Type

export const ReconciliationMismatchCountQuery = Schema.Struct(MismatchFilter)

export type ReconciliationMismatchCountQuery = typeof ReconciliationMismatchCountQuery.Type

export const ReconciliationMismatchParams = Schema.Struct({ id: ReconciliationMismatchId })

export const ReconciliationResolveRequest = Schema.Struct({
  note: Schema.String.check(Schema.isMinLength(1))
})

export type ReconciliationResolveRequest = typeof ReconciliationResolveRequest.Type

export const ReconciliationGroup = HttpApiGroup.make("reconciliation")
  .add(
    HttpApiEndpoint.post("start", "/reconciliation/runs", {
      headers: IdempotentHeaders,
      payload: ReconciliationRunRequest.pipe(HttpApiSchema.asJson()),
      success: ReconciliationRunsStarted.pipe(HttpApiSchema.status(202)),
      error: reconciliationWriteErrors
    }),
    HttpApiEndpoint.get("listRuns", "/reconciliation/runs", {
      query: ReconciliationRunsQuery,
      success: ReconciliationRunPage,
      error: reconciliationReadErrors
    }),
    HttpApiEndpoint.get("listMismatches", "/reconciliation/mismatches", {
      query: ReconciliationMismatchesQuery,
      success: ReconciliationMismatchPage,
      error: reconciliationReadErrors
    }),
    HttpApiEndpoint.get("countMismatches", "/reconciliation/mismatches/counts", {
      query: ReconciliationMismatchCountQuery,
      success: ReconciliationMismatchCounts,
      error: reconciliationReadErrors
    }),
    HttpApiEndpoint.post("resolve", "/reconciliation/mismatches/:id/resolve", {
      params: ReconciliationMismatchParams,
      headers: IdempotentHeaders,
      payload: ReconciliationResolveRequest.pipe(HttpApiSchema.asJson()),
      success: ReconciliationMismatch,
      error: reconciliationWriteErrors
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
