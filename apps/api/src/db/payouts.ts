import type { ApiKeyMode } from "@zepay/api-spec"
import { Effect } from "effect"
import { Schema } from "effect"
import type { MerchantId, Payout, PayoutId, PayoutState } from "@zepay/domain"
import {
  Money as MoneySchema,
  Payout as PayoutSchema,
  Timestamp as TimestampSchema
} from "@zepay/domain"
import { all, contains, first, run, statement } from "./d1.ts"

export interface PayoutRow {
  readonly id: string
  readonly merchant_id: string
  readonly state: string
  readonly amount_minor: string
  readonly currency: string
  readonly recipient_name: string | null
  readonly phone_number: string
  readonly network: string
  readonly country: string
  readonly reason: string | null
  readonly failure_reason: string | null
  readonly fee_minor: string | null
  readonly fee_currency: string | null
  readonly fee_source: string | null
  readonly payout_json: string
  readonly key_mode: ApiKeyMode
  readonly created_at: string
  readonly updated_at: string
}

const encodeMoney = Schema.encodeSync(MoneySchema)
const encodeTimestamp = Schema.encodeSync(TimestampSchema)
const encodePayout = Schema.encodeSync(PayoutSchema)

export interface PayoutListFilter {
  readonly mode: ApiKeyMode
  readonly limit: number
  readonly cursor?: string | undefined
  readonly q?: string | undefined
  readonly state?: PayoutState | undefined
  readonly status?: "open" | "done" | undefined
  readonly currency?: string | undefined
  readonly network?: string | undefined
  readonly createdAfter?: string | undefined
  readonly createdBefore?: string | undefined
}

export interface PayoutCountsFilter {
  readonly mode: ApiKeyMode
  readonly q?: string | undefined
  readonly currency?: string | undefined
  readonly network?: string | undefined
  readonly createdAfter?: string | undefined
  readonly createdBefore?: string | undefined
}

export interface PayoutCountRow {
  readonly all_count: number
  readonly pending: number
  readonly processing: number
  readonly succeeded: number
  readonly failed: number
}

const likeTerms = (query: string): ReadonlyArray<string> => {
  const trimmed = query.trim()
  const terms = new Set<string>()
  if (trimmed !== "") {
    terms.add(trimmed)
  }
  const digits = trimmed.replaceAll(/[.,\s]/gu, "")
  if (digits !== "" && digits !== trimmed && /^\d+$/u.test(digits)) {
    terms.add(digits)
  }
  return Array.from(terms)
}

export const projectPayout = (db: D1Database, payout: Payout, mode: ApiKeyMode): Effect.Effect<void> => {
  const money = encodeMoney(payout.amount)
  const fee = payout.fee
  return run("payouts.upsert", () =>
    statement(
      db,
      `INSERT INTO payouts
        (id, merchant_id, state, amount_minor, currency, recipient_name, phone_number, network, country,
         reason, failure_reason, fee_minor, fee_currency, fee_source, payout_json, created_at, updated_at, key_mode)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         state = excluded.state,
         failure_reason = excluded.failure_reason,
         fee_minor = excluded.fee_minor,
         fee_currency = excluded.fee_currency,
         fee_source = excluded.fee_source,
         payout_json = excluded.payout_json,
         updated_at = excluded.updated_at`,
      payout.id,
      payout.merchantId,
      payout.state,
      money.amount,
      money.currency,
      payout.recipient.name ?? null,
      payout.recipient.phoneNumber,
      payout.recipient.network,
      payout.recipient.country,
      payout.reason ?? null,
      payout.failureReason ?? null,
      fee === undefined ? null : encodeMoney(fee.amount).amount,
      fee === undefined ? null : encodeMoney(fee.amount).currency,
      fee === undefined ? null : fee.source,
      JSON.stringify(encodePayout(payout)),
      encodeTimestamp(payout.createdAt),
      encodeTimestamp(payout.updatedAt),
      mode
    ).run()
  )
}

export const projectPayoutReferences = (
  db: D1Database,
  merchantId: MerchantId,
  payoutId: PayoutId,
  references: ReadonlyArray<{
    readonly attemptId: string
    readonly connectorAccountId: string
    readonly reference: string
  }>,
  at: string
): Effect.Effect<void> => {
  if (references.length === 0) {
    return Effect.void
  }
  return run("payout_references.insert", () =>
    db.batch(
      references.map((entry) =>
        statement(
          db,
          `INSERT INTO payout_references (connector_account_id, reference, payout_id, merchant_id, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (connector_account_id, reference) DO NOTHING`,
          entry.connectorAccountId,
          entry.reference,
          payoutId,
          merchantId,
          at
        )
      )
    )
  )
}

const groupClause = (status: "open" | "done"): string =>
  status === "open"
    ? "state IN ('pending', 'processing')"
    : "state IN ('succeeded', 'failed')"

const whereOf = (
  merchantId: MerchantId,
  filter: PayoutListFilter | PayoutCountsFilter
) => {
  const clauses: Array<string> = ["merchant_id = ?", "key_mode = ?"]
  const params: Array<unknown> = [merchantId, filter.mode]
  const search = likeTerms(filter.q ?? "").flatMap((term) => {
    params.push(term, term, term)
    return [contains("id"), contains("phone_number"), contains("payout_json")]
  })
  if (search.length > 0) {
    clauses.push(`(${search.join(" OR ")})`)
  }
  if (filter.currency !== undefined) {
    clauses.push("currency = ?")
    params.push(filter.currency)
  }
  if (filter.network !== undefined) {
    clauses.push("network = ?")
    params.push(filter.network)
  }
  if (filter.createdAfter !== undefined) {
    clauses.push("created_at >= ?")
    params.push(filter.createdAfter)
  }
  if (filter.createdBefore !== undefined) {
    clauses.push("created_at <= ?")
    params.push(filter.createdBefore)
  }
  return { clauses, params }
}

export const listPayouts = (
  db: D1Database,
  merchantId: MerchantId,
  filter: PayoutListFilter
): Effect.Effect<ReadonlyArray<PayoutRow>> => {
  const base = whereOf(merchantId, filter)
  const clauses: Array<string> = [...base.clauses]
  const params: Array<unknown> = [...base.params]
  if (filter.cursor !== undefined) {
    clauses.push("id < ?")
    params.push(filter.cursor)
  }
  if (filter.state !== undefined) {
    clauses.push("state = ?")
    params.push(filter.state)
  }
  if (filter.status !== undefined) {
    clauses.push(groupClause(filter.status))
  }
  params.push(filter.limit + 1)
  return all<PayoutRow>("payouts.list", () =>
    statement(
      db,
      `SELECT * FROM payouts WHERE ${clauses.join(" AND ")} ORDER BY id DESC LIMIT ?`,
      ...params
    ).all<PayoutRow>()
  )
}

export const countPayouts = (
  db: D1Database,
  merchantId: MerchantId,
  filter: PayoutCountsFilter
): Effect.Effect<PayoutCountRow | undefined> => {
  const base = whereOf(merchantId, filter)
  return first<PayoutCountRow>("payouts.counts", () =>
    statement(
      db,
      `SELECT
        COUNT(*) AS all_count,
        COALESCE(SUM(CASE WHEN state = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
        COALESCE(SUM(CASE WHEN state = 'processing' THEN 1 ELSE 0 END), 0) AS processing,
        COALESCE(SUM(CASE WHEN state = 'succeeded' THEN 1 ELSE 0 END), 0) AS succeeded,
        COALESCE(SUM(CASE WHEN state = 'failed' THEN 1 ELSE 0 END), 0) AS failed
       FROM payouts WHERE ${base.clauses.join(" AND ")}`,
      ...base.params
    ).all<PayoutCountRow>()
  )
}

export const payoutRowOf = (
  db: D1Database,
  merchantId: MerchantId,
  id: PayoutId
): Effect.Effect<PayoutRow | undefined> =>
  first<PayoutRow>("payouts.byId", () =>
    statement(db, "SELECT * FROM payouts WHERE id = ? AND merchant_id = ?", id, merchantId).all<PayoutRow>()
  )

/** Payouts the sweep asks their provider about, oldest first. */
export const processingPayouts = (
  db: D1Database,
  updatedBefore: string,
  limit: number
): Effect.Effect<ReadonlyArray<PayoutRow>> =>
  all<PayoutRow>("payouts.processing", () =>
    statement(
      db,
      "SELECT * FROM payouts WHERE state = 'processing' AND updated_at <= ? ORDER BY updated_at ASC LIMIT ?",
      updatedBefore,
      limit
    ).all<PayoutRow>()
  )
