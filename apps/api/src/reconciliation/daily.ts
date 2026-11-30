import { Effect, Schema } from "effect"
import { IdGenerator, ReconciliationRunId } from "@zepay/domain"
import { all, statement } from "../db/d1.ts"
import { claimRun } from "../db/reconciliation.ts"
import type { FlowParams } from "../workflows/payload.ts"
import { nowIso } from "../time.ts"

const DAY_MS = 24 * 60 * 60 * 1000

const batchSize = 100

const decodeRunId = Schema.decodeUnknownSync(ReconciliationRunId)

interface EnabledAccountRow {
  readonly id: string
  readonly merchant_id: string
}

interface Instance {
  readonly id: string
  readonly params: FlowParams
}

/**
 * The reconciliation cron is its own hour: the daily archive runs at 00:10 and
 * the five-minute sweep never touches provider history, so a slow run cannot
 * delay either.
 */
export const isReconciliationRun = (scheduledTime: number): boolean => {
  const at = new Date(scheduledTime)
  return at.getUTCHours() === 3 && at.getUTCMinutes() === 0
}

export const previousDay = (scheduledTime: number): string =>
  new Date(scheduledTime - DAY_MS).toISOString().slice(0, 10)

const enabledAccounts = (db: D1Database): Effect.Effect<ReadonlyArray<EnabledAccountRow>> =>
  all<EnabledAccountRow>("reconciliation.enabledAccounts", () =>
    statement(
      db,
      `SELECT ca.id, ca.merchant_id FROM connector_accounts ca
       JOIN merchants m ON m.id = ca.merchant_id
       WHERE m.status = 'active'
       ORDER BY ca.created_at ASC`
    ).all<EnabledAccountRow>()
  )

const chunks = <A>(items: ReadonlyArray<A>, size: number): ReadonlyArray<ReadonlyArray<A>> => {
  const result: Array<ReadonlyArray<A>> = []
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size))
  }
  return result
}

/**
 * One instance per provider account for the day that just ended. A run row is
 * written first, so the instance id is stable data the dashboard can read while
 * the workflow is still working.
 */
export const startDailyReconciliation = Effect.fn("reconciliation.startDaily")(function* (
  env: Env,
  scheduledAtMs: number
): Effect.fn.Return<number, never, IdGenerator> {
  if (!isReconciliationRun(scheduledAtMs)) {
    return 0
  }
  const day = previousDay(scheduledAtMs)
  const accounts = yield* enabledAccounts(env.DB)
  const ids = yield* IdGenerator
  const instances: Array<Instance> = []
  for (const account of accounts) {
    const run = yield* claimRun(env.DB, {
      id: yield* ids.reconciliationRunId(),
      merchantId: account.merchant_id,
      connectorAccountId: account.id,
      day,
      at: yield* nowIso
    })
    if (run === undefined) {
      continue
    }
    instances.push({
      id: `reconciliation-${run.id}-${crypto.randomUUID()}`,
      params: { kind: "reconciliation", runId: decodeRunId(run.id) }
    })
  }
  let started = 0
  for (const chunk of chunks(instances, batchSize)) {
    const batch = yield* Effect.promise(() => env.FLOWS.createBatch({ instances: [...chunk] }))
    started += batch.created.length
    if (batch.errors.length > 0) {
      yield* Effect.logWarning(
        `reconciliation instances were not created: ${batch.errors.map((error) => error.message).join("; ")}`
      )
    }
  }
  return started
})
