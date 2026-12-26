import { Effect, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentKeyMode, CurrentMerchant, ZepayApi } from "@zepay/api-spec"
import {
  IdGenerator,
  ReconciliationMismatchId,
  ReconciliationMismatchNotFound,
  ReconciliationRunId,
  ValidationFailed
} from "@zepay/domain"
import type { ReconciliationMismatchPage, ReconciliationRunPage } from "@zepay/api-spec"
import { Bindings } from "../env.ts"
import { accountById, listAccounts } from "../db/connector-accounts.ts"
import {
  claimRun,
  countMismatches,
  listMismatches,
  listRuns,
  mismatchOfMerchant,
  mismatchOfRow,
  resolveMismatch,
  runOfRow
} from "../db/reconciliation.ts"
import type { ReconciliationRunRow } from "../db/reconciliation.ts"
import { nowIso } from "../time.ts"
import { run } from "./payments.ts"

const decodeRunId = Schema.decodeUnknownSync(ReconciliationRunId)
const decodeMismatchId = Schema.decodeUnknownSync(ReconciliationMismatchId)

/** A day the clock can represent, not just four digits and two dashes. */
const isRealDay = (day: string): boolean => {
  const parsed = new Date(`${day}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day
}

const runPage = (rows: ReadonlyArray<ReconciliationRunRow>, limit: number): ReconciliationRunPage => {
  const visible = rows.slice(0, limit)
  const last = visible.at(-1)
  return rows.length > limit && last !== undefined
    ? { data: visible.map(runOfRow), hasMore: true, nextCursor: last.id }
    : { data: visible.map(runOfRow), hasMore: false }
}

export const ReconciliationLive = HttpApiBuilder.group(ZepayApi, "reconciliation", (handlers) =>
  handlers
    .handle("start", ({ payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const ids = yield* IdGenerator
          if (!isRealDay(payload.date)) {
            return yield* Effect.fail(
              new ValidationFailed({ issues: [{ path: ["date"], message: "that day does not exist" }] })
            )
          }
          const keyMode = yield* CurrentKeyMode
          const accounts =
            payload.connectorAccountId === undefined
              ? yield* listAccounts(env.DB, merchantId, keyMode, 100)
              : yield* Effect.map(accountById(env.DB, merchantId, payload.connectorAccountId), (account) =>
                  account === undefined || account.mode !== keyMode ? [] : [account]
                )
          if (accounts.length === 0) {
            return yield* Effect.fail(
              new ValidationFailed({
                issues: [{ path: ["connectorAccountId"], message: "no provider account matches" }]
              })
            )
          }
          const at = yield* nowIso
          const rows: Array<ReconciliationRunRow> = []
          for (const account of accounts) {
            const row = yield* claimRun(env.DB, {
              id: yield* ids.reconciliationRunId(),
              merchantId,
              connectorAccountId: account.id,
              day: payload.date,
              at
            })
            if (row !== undefined) {
              rows.push(row)
            }
          }
          if (rows.length === 0) {
            return yield* Effect.fail(
              new ValidationFailed({ issues: [{ path: ["date"], message: "no run could be started" }] })
            )
          }
          const instances = rows.map((row) => ({
            id: `reconciliation-${row.id}-${crypto.randomUUID()}`,
            params: { kind: "reconciliation" as const, runId: decodeRunId(row.id) }
          }))
          const batch = yield* Effect.promise(() => env.FLOWS.createBatch({ instances }))
          if (batch.errors.length > 0) {
            yield* Effect.logWarning(
              `reconciliation instances were not created: ${batch.errors.map((error) => error.message).join("; ")}`
            )
          }
          const [first, ...rest] = rows.map(runOfRow)
          if (first === undefined) {
            return yield* Effect.die(new Error("a claimed run disappeared"))
          }
          return { runs: [first, ...rest] }
        })
      )
    )
    .handle("listRuns", ({ query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const limit = query.limit ?? 20
          const rows = yield* listRuns(env.DB, merchantId, {
            mode: yield* CurrentKeyMode,
            limit,
            cursor: query.cursor,
            day: query.date,
            connectorAccountId: query.connectorAccountId,
            state: query.state
          })
          return runPage(rows, limit)
        })
      )
    )
    .handle("listMismatches", ({ query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const limit = query.limit ?? 20
          const rows = yield* listMismatches(env.DB, merchantId, {
            mode: yield* CurrentKeyMode,
            limit,
            cursor: query.cursor,
            run: query.run,
            kind: query.kind,
            state: query.state
          })
          const visible = rows.slice(0, limit)
          const last = visible.at(-1)
          const page: ReconciliationMismatchPage =
            rows.length > limit && last !== undefined
              ? { data: visible.map(mismatchOfRow), hasMore: true, nextCursor: last.id }
              : { data: visible.map(mismatchOfRow), hasMore: false }
          return page
        })
      )
    )
    .handle("countMismatches", ({ query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const counts = yield* countMismatches(env.DB, merchantId, {
            mode: yield* CurrentKeyMode,
            run: query.run,
            kind: query.kind
          })
          return {
            all: counts?.all_count ?? 0,
            open: counts?.open ?? 0,
            resolved: counts?.resolved ?? 0
          }
        })
      )
    )
    .handle("resolve", ({ params, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const id = decodeMismatchId(params.id)
          const current = yield* mismatchOfMerchant(env.DB, merchantId, yield* CurrentKeyMode, id)
          if (current === undefined) {
            return yield* Effect.fail(new ReconciliationMismatchNotFound({ mismatchId: id }))
          }
          const at = yield* nowIso
          yield* resolveMismatch(env.DB, {
            id,
            note: payload.note,
            resolvedBy: merchantId,
            at
          })
          const settled = yield* mismatchOfMerchant(env.DB, merchantId, yield* CurrentKeyMode, id)
          if (settled === undefined) {
            return yield* Effect.die(new Error("a resolved mismatch disappeared"))
          }
          return mismatchOfRow(settled)
        })
      )
    )
)
