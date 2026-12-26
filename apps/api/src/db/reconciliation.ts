import type { ApiKeyMode } from "@zepay/api-spec"
import { Effect, Schema } from "effect"
import type {
  MismatchKind,
  MismatchSide,
  ReconciliationMismatch,
  ReconciliationRun,
  ReconciliationRunState,
  ReconciliationSubject
} from "@zepay/domain"
import {
  ConnectorAccountId as ConnectorAccountIdSchema,
  MismatchKind as MismatchKindSchema,
  MismatchSide as MismatchSideSchema,
  MismatchState as MismatchStateSchema,
  PaymentId as PaymentIdSchema,
  ReconciliationMismatchId as ReconciliationMismatchIdSchema,
  ReconciliationRunId as ReconciliationRunIdSchema,
  ReconciliationRunState as ReconciliationRunStateSchema,
  ReconciliationSubject as ReconciliationSubjectSchema,
  RefundId as RefundIdSchema,
  Timestamp as TimestampSchema
} from "@zepay/domain"
import { all, first, run, runChanges, statement } from "./d1.ts"

export interface ReconciliationRunRow {
  readonly id: string
  readonly merchant_id: string
  readonly connector_account_id: string
  readonly day: string
  readonly state: string
  readonly phase: string
  readonly cursor: string | null
  readonly checked: number
  readonly matched: number
  readonly mismatches: number
  readonly error: string | null
  readonly started_at: string
  readonly finished_at: string | null
}

export interface ReconciliationMismatchRow {
  readonly id: string
  readonly run_id: string
  readonly merchant_id: string
  readonly connector_account_id: string
  readonly day: string
  readonly kind: string
  readonly subject: string
  readonly reference: string
  readonly payment_id: string | null
  readonly refund_id: string | null
  readonly zepay_json: string
  readonly provider_json: string
  readonly state: string
  readonly note: string | null
  readonly resolved_by: string | null
  readonly resolved_at: string | null
  readonly created_at: string
}

const decodeTimestamp = Schema.decodeUnknownSync(TimestampSchema)
const decodeAccount = Schema.decodeUnknownSync(ConnectorAccountIdSchema)
const decodeRunId = Schema.decodeUnknownSync(ReconciliationRunIdSchema)
const decodeMismatchId = Schema.decodeUnknownSync(ReconciliationMismatchIdSchema)
const decodeRunState = Schema.decodeUnknownSync(ReconciliationRunStateSchema)
const decodeKind = Schema.decodeUnknownSync(MismatchKindSchema)
const decodeSubject = Schema.decodeUnknownSync(ReconciliationSubjectSchema)
const decodeMismatchState = Schema.decodeUnknownSync(MismatchStateSchema)
const decodeSide = Schema.decodeUnknownSync(Schema.fromJsonString(MismatchSideSchema))
const decodePaymentId = Schema.decodeUnknownSync(PaymentIdSchema)
const decodeRefundId = Schema.decodeUnknownSync(RefundIdSchema)

export const encodeSide = (side: MismatchSide): string => JSON.stringify(Schema.encodeSync(MismatchSideSchema)(side))

export const runOfRow = (row: ReconciliationRunRow): ReconciliationRun => ({
  id: decodeRunId(row.id),
  connectorAccountId: decodeAccount(row.connector_account_id),
  day: row.day,
  state: decodeRunState(row.state),
  checked: row.checked,
  matched: row.matched,
  mismatches: row.mismatches,
  startedAt: decodeTimestamp(row.started_at),
  ...(row.finished_at === null ? undefined : { finishedAt: decodeTimestamp(row.finished_at) })
})

export const mismatchOfRow = (row: ReconciliationMismatchRow): ReconciliationMismatch => ({
  id: decodeMismatchId(row.id),
  runId: decodeRunId(row.run_id),
  connectorAccountId: decodeAccount(row.connector_account_id),
  day: row.day,
  kind: decodeKind(row.kind),
  subject: decodeSubject(row.subject),
  reference: row.reference,
  ...(row.payment_id === null ? undefined : { paymentId: decodePaymentId(row.payment_id) }),
  ...(row.refund_id === null ? undefined : { refundId: decodeRefundId(row.refund_id) }),
  zepay: decodeSide(row.zepay_json),
  provider: decodeSide(row.provider_json),
  state: decodeMismatchState(row.state),
  ...(row.note === null ? undefined : { note: row.note }),
  ...(row.resolved_by === null ? undefined : { resolvedBy: row.resolved_by }),
  ...(row.resolved_at === null ? undefined : { resolvedAt: decodeTimestamp(row.resolved_at) }),
  createdAt: decodeTimestamp(row.created_at)
})

export interface ClaimRunInput {
  readonly id: string
  readonly merchantId: string
  readonly connectorAccountId: string
  readonly day: string
  readonly at: string
}

/**
 * One run per provider account and day. A finished or failed run is reset so a
 * manual "run now" re-reads the same day; a run that is still pending or
 * running keeps its cursor, and starting it again resumes where it stopped.
 */
export const claimRun = (
  db: D1Database,
  input: ClaimRunInput
): Effect.Effect<ReconciliationRunRow | undefined> =>
  Effect.flatMap(
    run("reconciliation_runs.claim", () =>
      statement(
        db,
        `INSERT INTO reconciliation_runs
           (id, merchant_id, connector_account_id, day, state, phase, cursor, checked, matched, mismatches, error, started_at, finished_at)
         VALUES (?, ?, ?, ?, 'pending', 'payments', NULL, 0, 0, 0, NULL, ?, NULL)
         ON CONFLICT (connector_account_id, day) DO UPDATE SET
           state = 'pending',
           phase = 'payments',
           cursor = NULL,
           checked = 0,
           matched = 0,
           mismatches = 0,
           error = NULL,
           started_at = excluded.started_at,
           finished_at = NULL
         WHERE reconciliation_runs.state IN ('completed', 'failed')`,
        input.id,
        input.merchantId,
        input.connectorAccountId,
        input.day,
        input.at
      ).run()
    ),
    () => runByAccountDay(db, input.connectorAccountId, input.day)
  )

export const runByAccountDay = (
  db: D1Database,
  connectorAccountId: string,
  day: string
): Effect.Effect<ReconciliationRunRow | undefined> =>
  first<ReconciliationRunRow>("reconciliation_runs.byAccountDay", () =>
    statement(
      db,
      "SELECT * FROM reconciliation_runs WHERE connector_account_id = ? AND day = ?",
      connectorAccountId,
      day
    ).all<ReconciliationRunRow>()
  )

export const runById = (db: D1Database, id: string): Effect.Effect<ReconciliationRunRow | undefined> =>
  first<ReconciliationRunRow>("reconciliation_runs.byId", () =>
    statement(db, "SELECT * FROM reconciliation_runs WHERE id = ?", id).all<ReconciliationRunRow>()
  )

export const runOfMerchant = (
  db: D1Database,
  merchantId: string,
  id: string
): Effect.Effect<ReconciliationRunRow | undefined> =>
  first<ReconciliationRunRow>("reconciliation_runs.ofMerchant", () =>
    statement(
      db,
      "SELECT * FROM reconciliation_runs WHERE id = ? AND merchant_id = ?",
      id,
      merchantId
    ).all<ReconciliationRunRow>()
  )

export const markRunRunning = (db: D1Database, id: string): Effect.Effect<void> =>
  run("reconciliation_runs.running", () =>
    statement(db, "UPDATE reconciliation_runs SET state = 'running' WHERE id = ? AND state = 'pending'", id).run()
  )

export interface RunProgress {
  readonly id: string
  readonly phase: string
  readonly cursor: string | null
  readonly checked: number
  readonly matched: number
  readonly mismatches: number
}

export const saveProgress = (db: D1Database, progress: RunProgress): Effect.Effect<void> =>
  run("reconciliation_runs.progress", () =>
    statement(
      db,
      `UPDATE reconciliation_runs
       SET state = 'running', phase = ?, cursor = ?, checked = ?, matched = ?, mismatches = ?
       WHERE id = ?`,
      progress.phase,
      progress.cursor,
      progress.checked,
      progress.matched,
      progress.mismatches,
      progress.id
    ).run()
  )

export const finishRun = (db: D1Database, progress: RunProgress, at: string): Effect.Effect<void> =>
  run("reconciliation_runs.finish", () =>
    statement(
      db,
      `UPDATE reconciliation_runs
       SET state = 'completed', phase = ?, cursor = NULL, checked = ?, matched = ?, mismatches = ?, finished_at = ?
       WHERE id = ?`,
      progress.phase,
      progress.checked,
      progress.matched,
      progress.mismatches,
      at,
      progress.id
    ).run()
  )

export const failRun = (db: D1Database, id: string, reason: string, at: string): Effect.Effect<void> =>
  run("reconciliation_runs.fail", () =>
    statement(
      db,
      "UPDATE reconciliation_runs SET state = 'failed', error = ?, finished_at = ? WHERE id = ?",
      reason,
      at,
      id
    ).run()
  )

export interface RunListFilter {
  readonly mode: ApiKeyMode
  readonly limit: number
  readonly cursor?: string | undefined
  readonly day?: string | undefined
  readonly connectorAccountId?: string | undefined
  readonly state?: ReconciliationRunState | undefined
}

/** Binds one mode. A provider account is test or live, and so is every check of it. */
const accountInMode = "connector_account_id IN (SELECT id FROM connector_accounts WHERE mode = ?)"

export const listRuns = (
  db: D1Database,
  merchantId: string,
  filter: RunListFilter
): Effect.Effect<ReadonlyArray<ReconciliationRunRow>> => {
  const where: Array<string> = ["merchant_id = ?", accountInMode]
  const params: Array<unknown> = [merchantId, filter.mode]
  if (filter.cursor !== undefined) {
    where.push("id < ?")
    params.push(filter.cursor)
  }
  if (filter.day !== undefined) {
    where.push("day = ?")
    params.push(filter.day)
  }
  if (filter.connectorAccountId !== undefined) {
    where.push("connector_account_id = ?")
    params.push(filter.connectorAccountId)
  }
  if (filter.state !== undefined) {
    where.push("state = ?")
    params.push(filter.state)
  }
  params.push(filter.limit + 1)
  return all<ReconciliationRunRow>("reconciliation_runs.list", () =>
    statement(
      db,
      `SELECT * FROM reconciliation_runs WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`,
      ...params
    ).all<ReconciliationRunRow>()
  )
}

export interface MismatchInsert {
  readonly id: string
  readonly runId: string
  readonly merchantId: string
  readonly connectorAccountId: string
  readonly day: string
  readonly kind: MismatchKind
  readonly subject: ReconciliationSubject
  readonly reference: string
  readonly paymentId?: string | undefined
  readonly refundId?: string | undefined
  readonly zepay: MismatchSide
  readonly provider: MismatchSide
  readonly at: string
}

/**
 * One row per difference, so a resumed run or a second pass over the same day
 * reports it once. A difference somebody already resolved stays resolved.
 */
export const insertMismatch = (db: D1Database, input: MismatchInsert): Effect.Effect<boolean> =>
  Effect.map(
    runChanges("reconciliation_mismatches.insert", () =>
      statement(
        db,
        `INSERT INTO reconciliation_mismatches
           (id, run_id, merchant_id, connector_account_id, day, kind, subject, reference, payment_id, refund_id,
            zepay_json, provider_json, state, note, resolved_by, resolved_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, NULL, NULL, ?)
         ON CONFLICT (run_id, kind, subject, reference) DO NOTHING`,
        input.id,
        input.runId,
        input.merchantId,
        input.connectorAccountId,
        input.day,
        input.kind,
        input.subject,
        input.reference,
        input.paymentId ?? null,
        input.refundId ?? null,
        encodeSide(input.zepay),
        encodeSide(input.provider),
        input.at
      ).run()
    ),
    (changes) => changes > 0
  )

export interface MismatchListFilter {
  readonly mode: ApiKeyMode
  readonly limit: number
  readonly cursor?: string | undefined
  readonly run?: string | undefined
  readonly kind?: MismatchKind | undefined
  readonly state?: "open" | "resolved" | undefined
}

export const listMismatches = (
  db: D1Database,
  merchantId: string,
  filter: MismatchListFilter
): Effect.Effect<ReadonlyArray<ReconciliationMismatchRow>> => {
  const where: Array<string> = ["merchant_id = ?", accountInMode]
  const params: Array<unknown> = [merchantId, filter.mode]
  if (filter.cursor !== undefined) {
    where.push("id < ?")
    params.push(filter.cursor)
  }
  if (filter.run !== undefined) {
    where.push("run_id = ?")
    params.push(filter.run)
  }
  if (filter.kind !== undefined) {
    where.push("kind = ?")
    params.push(filter.kind)
  }
  if (filter.state !== undefined) {
    where.push("state = ?")
    params.push(filter.state)
  }
  params.push(filter.limit + 1)
  return all<ReconciliationMismatchRow>("reconciliation_mismatches.list", () =>
    statement(
      db,
      `SELECT * FROM reconciliation_mismatches WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`,
      ...params
    ).all<ReconciliationMismatchRow>()
  )
}

export interface MismatchCountRow {
  readonly all_count: number
  readonly open: number
  readonly resolved: number
}

export const countMismatches = (
  db: D1Database,
  merchantId: string,
  filter: { readonly mode: ApiKeyMode; readonly run?: string | undefined; readonly kind?: MismatchKind | undefined }
): Effect.Effect<MismatchCountRow | undefined> => {
  const where: Array<string> = ["merchant_id = ?", accountInMode]
  const params: Array<unknown> = [merchantId, filter.mode]
  if (filter.run !== undefined) {
    where.push("run_id = ?")
    params.push(filter.run)
  }
  if (filter.kind !== undefined) {
    where.push("kind = ?")
    params.push(filter.kind)
  }
  return first<MismatchCountRow>("reconciliation_mismatches.counts", () =>
    statement(
      db,
      `SELECT
         COUNT(*) AS all_count,
         COALESCE(SUM(CASE WHEN state = 'open' THEN 1 ELSE 0 END), 0) AS open,
         COALESCE(SUM(CASE WHEN state = 'resolved' THEN 1 ELSE 0 END), 0) AS resolved
       FROM reconciliation_mismatches WHERE ${where.join(" AND ")}`,
      ...params
    ).all<MismatchCountRow>()
  )
}

export const mismatchOfMerchant = (
  db: D1Database,
  merchantId: string,
  mode: ApiKeyMode,
  id: string
): Effect.Effect<ReconciliationMismatchRow | undefined> =>
  first<ReconciliationMismatchRow>("reconciliation_mismatches.ofMerchant", () =>
    statement(
      db,
      `SELECT * FROM reconciliation_mismatches WHERE id = ? AND merchant_id = ? AND ${accountInMode}`,
      id,
      merchantId,
      mode
    ).all<ReconciliationMismatchRow>()
  )

export const resolveMismatch = (
  db: D1Database,
  input: {
    readonly id: string
    readonly note: string
    readonly resolvedBy: string
    readonly at: string
  }
): Effect.Effect<void> =>
  run("reconciliation_mismatches.resolve", () =>
    statement(
      db,
      `UPDATE reconciliation_mismatches
       SET state = 'resolved', note = ?, resolved_by = ?, resolved_at = ?
       WHERE id = ?`,
      input.note,
      input.resolvedBy,
      input.at,
      input.id
    ).run()
  )

export interface DayPaymentRow {
  readonly id: string
  readonly intent_json: string
}

/** Payments whose projection changed during the day, oldest first. */
export const dayPayments = (
  db: D1Database,
  connectorAccountId: string,
  range: { readonly from: string; readonly to: string; readonly cursor: string; readonly limit: number }
): Effect.Effect<ReadonlyArray<DayPaymentRow>> =>
  all<DayPaymentRow>("reconciliation.dayPayments", () =>
    statement(
      db,
      `SELECT p.id, p.intent_json FROM payments p
       WHERE p.updated_at >= ? AND p.updated_at < ? AND p.id > ?
         AND EXISTS (
           SELECT 1 FROM payment_references r
           WHERE r.payment_id = p.id AND r.connector_account_id = ?
         )
       ORDER BY p.id ASC LIMIT ?`,
      range.from,
      range.to,
      range.cursor,
      connectorAccountId,
      range.limit
    ).all<DayPaymentRow>()
  )

export interface DayRefundRow {
  readonly id: string
  readonly intent_id: string
  readonly refund_json: string
  readonly reference: string
}

/** Refunds the provider holds a reference for, oldest first. */
export const dayRefunds = (
  db: D1Database,
  connectorAccountId: string,
  range: { readonly from: string; readonly to: string; readonly cursor: string; readonly limit: number }
): Effect.Effect<ReadonlyArray<DayRefundRow>> =>
  all<DayRefundRow>("reconciliation.dayRefunds", () =>
    statement(
      db,
      `SELECT f.id, f.intent_id, f.refund_json, rr.reference FROM refunds f
       JOIN refund_references rr ON rr.refund_id = f.id AND rr.connector_account_id = ?
       WHERE f.updated_at >= ? AND f.updated_at < ? AND f.id > ?
       ORDER BY f.id ASC LIMIT ?`,
      connectorAccountId,
      range.from,
      range.to,
      range.cursor,
      range.limit
    ).all<DayRefundRow>()
  )

export interface DayPayoutRow {
  readonly id: string
  readonly payout_json: string
  readonly reference: string
}

/** Payouts the provider holds a reference for, oldest first. */
export const dayPayouts = (
  db: D1Database,
  connectorAccountId: string,
  range: { readonly from: string; readonly to: string; readonly cursor: string; readonly limit: number }
): Effect.Effect<ReadonlyArray<DayPayoutRow>> =>
  all<DayPayoutRow>("reconciliation.dayPayouts", () =>
    statement(
      db,
      `SELECT p.id, p.payout_json, MAX(pr.reference) AS reference FROM payouts p
       JOIN payout_references pr ON pr.payout_id = p.id AND pr.connector_account_id = ?
       WHERE p.updated_at >= ? AND p.updated_at < ? AND p.id > ?
       GROUP BY p.id
       ORDER BY p.id ASC LIMIT ?`,
      connectorAccountId,
      range.from,
      range.to,
      range.cursor,
      range.limit
    ).all<DayPayoutRow>()
  )

export const paymentReferenceFor = (
  db: D1Database,
  connectorAccountId: string,
  paymentId: string
): Effect.Effect<string | undefined> =>
  Effect.map(
    first<{ readonly reference: string }>("reconciliation.paymentReference", () =>
      statement(
        db,
        "SELECT reference FROM payment_references WHERE connector_account_id = ? AND payment_id = ? ORDER BY created_at DESC LIMIT 1",
        connectorAccountId,
        paymentId
      ).all<{ readonly reference: string }>()
    ),
    (row) => row?.reference
  )

export const paymentIdOfReference = (
  db: D1Database,
  connectorAccountId: string,
  reference: string
): Effect.Effect<string | undefined> =>
  Effect.map(
    first<{ readonly payment_id: string }>("reconciliation.paymentOfReference", () =>
      statement(
        db,
        "SELECT payment_id FROM payment_references WHERE connector_account_id = ? AND reference = ?",
        connectorAccountId,
        reference
      ).all<{ readonly payment_id: string }>()
    ),
    (row) => row?.payment_id
  )

export const refundIdOfReference = (
  db: D1Database,
  connectorAccountId: string,
  reference: string
): Effect.Effect<string | undefined> =>
  Effect.map(
    first<{ readonly refund_id: string }>("reconciliation.refundOfReference", () =>
      statement(
        db,
        "SELECT refund_id FROM refund_references WHERE connector_account_id = ? AND reference = ?",
        connectorAccountId,
        reference
      ).all<{ readonly refund_id: string }>()
    ),
    (row) => row?.refund_id
  )

export const payoutIdOfReference = (
  db: D1Database,
  connectorAccountId: string,
  reference: string
): Effect.Effect<string | undefined> =>
  Effect.map(
    first<{ readonly payout_id: string }>("reconciliation.payoutOfReference", () =>
      statement(
        db,
        "SELECT payout_id FROM payout_references WHERE connector_account_id = ? AND reference = ?",
        connectorAccountId,
        reference
      ).all<{ readonly payout_id: string }>()
    ),
    (row) => row?.payout_id
  )
