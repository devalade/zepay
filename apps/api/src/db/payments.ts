import type { ApiKeyMode } from "@zepay/api-spec"
import { Effect, Schema } from "effect"
import type {
  MerchantId,
  PaymentEvent,
  PaymentId,
  PaymentIntent,
  PaymentState,
  Refund,
  RefundId
} from "@zepay/domain"
import {
  Money as MoneySchema,
  PaymentEvent as PaymentEventSchema,
  PaymentIntent as PaymentIntentSchema,
  Refund as RefundSchema,
  Timestamp as TimestampSchema
} from "@zepay/domain"
import { all, contains, first, run, statement } from "./d1.ts"

export interface PaymentRow {
  readonly id: string
  readonly merchant_id: string
  readonly state: string
  readonly connector_account_id: string | null
  readonly amount_minor: string
  readonly currency: string
  readonly capture_mode: string
  readonly intent_json: string
  readonly created_at: string
  readonly updated_at: string
  readonly key_mode: "test" | "live" | null
}

export interface RefundRow {
  readonly id: string
  readonly merchant_id: string
  readonly intent_id: string
  readonly state: string
  readonly amount_minor: string
  readonly currency: string
  readonly refund_json: string
  readonly created_at: string
  readonly updated_at: string
}

/** What came after a payment: money given back, a fraud mark, a dispute. */
export interface AftermathRow {
  readonly refunded_minor: string | null
  readonly seller_verdict: string | null
  readonly dispute: "open" | "lost" | null
}

export interface ListedPaymentRow extends PaymentRow, AftermathRow {}

export interface EventRow {
  readonly intent_id: string
  readonly sequence: number
  readonly event_id: string
  readonly merchant_id: string
  readonly tag: string
  readonly event_json: string
  readonly occurred_at: string
}

const encodeMoney = Schema.encodeSync(MoneySchema)
const encodeTimestamp = Schema.encodeSync(TimestampSchema)
const encodeIntent = Schema.encodeSync(PaymentIntentSchema)
const encodeEvent = Schema.encodeSync(PaymentEventSchema)

export interface PaymentCountsFilter {
  readonly mode: ApiKeyMode
  readonly q?: string | undefined
  readonly currency?: string | undefined
  readonly connectorAccountId?: string | undefined
  readonly method?: string | undefined
  readonly createdAfter?: string | undefined
  readonly createdBefore?: string | undefined
}

export interface PaymentListFilter extends PaymentCountsFilter {
  readonly limit: number
  readonly cursor?: string | undefined
  readonly state?: PaymentState | undefined
  readonly group?: string | undefined
}

export interface PaymentCountRow {
  readonly all_count: number
  readonly succeeded: number
  readonly declined: number
  readonly failed: number
  readonly recovering: number
  readonly in_review: number
  readonly needs_action: number
  readonly canceled: number
  readonly refunded: number
  readonly needs_you: number
  readonly waiting: number
}

// The console shows a formatted amount ("1,250.00"), while the row stores
// minor units ("125000"). Searching the digits the shopper typed covers both.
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

// The value `PaymentMethodFilter` names. Null while the shopper has not picked.
export const methodColumn = (alias: string): string =>
  `CASE json_extract(${alias}.intent_json, '$.paymentMethod._tag')
    WHEN 'mobile_money' THEN json_extract(${alias}.intent_json, '$.paymentMethod.provider')
    ELSE json_extract(${alias}.intent_json, '$.paymentMethod._tag')
  END`

// A failed payment is a decline when its last attempt carries the provider's
// refusal. Any other error on that attempt is a provider failure.
const endedInDecline = (alias: string): string =>
  `EXISTS (
    SELECT 1 FROM json_each(${alias}.intent_json, '$.attempts') AS attempt
    WHERE attempt.key = json_array_length(${alias}.intent_json, '$.attempts') - 1
      AND json_extract(attempt.value, '$.error._tag') = 'ConnectorDeclined'
  )`

const fraudDecision = (alias: string): string =>
  `COALESCE(json_extract(${alias}.intent_json, '$.fraud.decision'), '')`

const inReview = (alias: string): string =>
  `(${alias}.state = 'requires_capture' AND ${fraudDecision(alias)} = 'review')`

// A review is its own tab, so it is not also a payment that needs action.
const needsAction = (alias: string): string =>
  `(${alias}.state IN ('requires_payment_method', 'requires_confirmation', 'requires_action', 'processing', 'partially_captured') OR (${alias}.state = 'requires_capture' AND NOT ${inReview(alias)}))`

const succeededRefunds = (alias: string): string =>
  `FROM refunds r WHERE r.intent_id = ${alias}.id AND r.merchant_id = ${alias}.merchant_id AND r.state = 'succeeded'`

// Null when nothing was refunded. Text, because D1 hands integers back as floats.
const refundedMinorColumn = (alias: string): string =>
  `(SELECT CAST(SUM(CAST(r.amount_minor AS INTEGER)) AS TEXT) ${succeededRefunds(alias)})`

const verdictColumn = (column: string, alias: string): string =>
  `(SELECT v.${column} FROM payment_verdicts v WHERE v.payment_id = ${alias}.id)`

const aftermathColumns = (alias: string): string =>
  `${refundedMinorColumn(alias)} AS refunded_minor, ${verdictColumn("seller", alias)} AS seller_verdict, ${verdictColumn("dispute", alias)} AS dispute`

const hasRefund = (alias: string): string => `EXISTS (SELECT 1 ${succeededRefunds(alias)})`

// An open dispute is lost when nobody answers it.
const needsYou = (alias: string): string =>
  `(${alias}.state IN ('requires_capture', 'partially_captured') OR COALESCE(${verdictColumn("dispute", alias)}, '') = 'open')`

const waiting = (alias: string): string =>
  `${alias}.state IN ('requires_payment_method', 'requires_confirmation', 'requires_action', 'processing', 'recovering')`

const groupClause = (group: string, alias: string): string | undefined => {
  switch (group) {
    case "succeeded":
      return `${alias}.state = 'succeeded'`
    case "canceled":
      return `${alias}.state = 'canceled'`
    case "refunded":
      return hasRefund(alias)
    case "needs_you":
      return needsYou(alias)
    case "waiting":
      return waiting(alias)
    case "needs_action":
      return needsAction(alias)
    case "in_review":
      return inReview(alias)
    case "recovering":
      return `${alias}.state = 'recovering'`
    case "declined":
      return `${alias}.state = 'failed' AND ${endedInDecline(alias)}`
    case "failed":
      return `${alias}.state = 'failed' AND NOT ${endedInDecline(alias)}`
    default:
      return undefined
  }
}

// Money taken per payment of one merchant, as `taken(intent_id, minor)`. Binds
// the merchant id. A held authorization is not money in, and a part capture
// counts for the part.
export const takenByPayment = `taken AS (
  SELECT e.intent_id AS intent_id,
         SUM(CAST(json_extract(e.event_json, '$.amount.amount') AS INTEGER)) AS minor
  FROM payment_events e
  WHERE e.merchant_id = ? AND e.tag IN ('payment_captured', 'payment_recovered')
  GROUP BY e.intent_id
)`

export const projectPayment = (
  db: D1Database,
  intent: PaymentIntent,
  keyMode?: "test" | "live"
): Effect.Effect<void> => {
  const money = encodeMoney(intent.amount)
  const lastAttempt = intent.attempts.at(-1)
  const userId = intent.metadata["user_id"]?.trim() ?? ""
  return run("payments.upsert", () =>
    statement(
      db,
      `INSERT INTO payments
        (id, merchant_id, state, connector_account_id, amount_minor, currency, capture_mode, intent_json, created_at, updated_at, user_id, key_mode)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         state = excluded.state,
         connector_account_id = excluded.connector_account_id,
         intent_json = excluded.intent_json,
         updated_at = excluded.updated_at,
         user_id = excluded.user_id,
         key_mode = COALESCE(excluded.key_mode, payments.key_mode)`,
      intent.id,
      intent.merchantId,
      intent.state,
      lastAttempt === undefined ? null : lastAttempt.connectorAccountId,
      money.amount,
      money.currency,
      intent.captureMode,
      JSON.stringify(encodeIntent(intent)),
      encodeTimestamp(intent.createdAt),
      encodeTimestamp(intent.updatedAt),
      userId === "" ? null : userId,
      keyMode ?? null
    ).run()
  )
}

/** Binds one mode. A payment nobody marked is a test one. */
export const inMode = (alias: string): string => `COALESCE(${alias}.key_mode, 'test') = ?`

/** The filters the list and its counts share, so a tab opens as many payments as it says. */
const whereOf = (merchantId: MerchantId, filter: PaymentCountsFilter) => {
  const where: Array<string> = ["merchant_id = ?", inMode("payments")]
  const params: Array<unknown> = [merchantId, filter.mode]
  const searchClauses = likeTerms(filter.q ?? "").flatMap((term) => {
    params.push(term, term)
    return [contains("id"), contains("intent_json")]
  })
  if (searchClauses.length > 0) {
    where.push(`(${searchClauses.join(" OR ")})`)
  }
  if (filter.currency !== undefined) {
    where.push("currency = ?")
    params.push(filter.currency)
  }
  if (filter.connectorAccountId !== undefined) {
    where.push("connector_account_id = ?")
    params.push(filter.connectorAccountId)
  }
  if (filter.method !== undefined) {
    where.push(`${methodColumn("payments")} = ?`)
    params.push(filter.method)
  }
  if (filter.createdAfter !== undefined) {
    where.push("created_at >= ?")
    params.push(filter.createdAfter)
  }
  if (filter.createdBefore !== undefined) {
    where.push("created_at <= ?")
    params.push(filter.createdBefore)
  }
  return { where, params }
}

export const listPayments = (
  db: D1Database,
  merchantId: MerchantId,
  filter: PaymentListFilter
): Effect.Effect<ReadonlyArray<ListedPaymentRow>> => {
  const { where, params } = whereOf(merchantId, filter)
  if (filter.cursor !== undefined) {
    where.push("id < ?")
    params.push(filter.cursor)
  }
  if (filter.state !== undefined) {
    where.push("state = ?")
    params.push(filter.state)
  }
  if (filter.group !== undefined) {
    const clause = groupClause(filter.group, "payments")
    if (clause !== undefined) {
      where.push(clause)
    }
  }
  params.push(filter.limit + 1)
  return all<ListedPaymentRow>("payments.list", () =>
    statement(
      db,
      `SELECT payments.*, ${aftermathColumns("payments")} FROM payments WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`,
      ...params
    ).all<ListedPaymentRow>()
  )
}

export const countPayments = (
  db: D1Database,
  merchantId: MerchantId,
  filter: PaymentCountsFilter
): Effect.Effect<PaymentCountRow | undefined> => {
  const { where, params } = whereOf(merchantId, filter)
  return first<PaymentCountRow>("payments.counts", () =>
    statement(
      db,
      `SELECT
        COUNT(*) AS all_count,
        COALESCE(SUM(CASE WHEN payments.state = 'succeeded' THEN 1 ELSE 0 END), 0) AS succeeded,
        COALESCE(SUM(CASE WHEN payments.state = 'canceled' THEN 1 ELSE 0 END), 0) AS canceled,
        COALESCE(SUM(CASE WHEN payments.state = 'recovering' THEN 1 ELSE 0 END), 0) AS recovering,
        COALESCE(SUM(CASE WHEN ${inReview("payments")} THEN 1 ELSE 0 END), 0) AS in_review,
        COALESCE(SUM(CASE WHEN ${needsAction("payments")} THEN 1 ELSE 0 END), 0) AS needs_action,
        COALESCE(SUM(CASE WHEN payments.state = 'failed' AND ${endedInDecline("payments")} THEN 1 ELSE 0 END), 0) AS declined,
        COALESCE(SUM(CASE WHEN payments.state = 'failed' AND NOT ${endedInDecline("payments")} THEN 1 ELSE 0 END), 0) AS failed,
        COALESCE(SUM(CASE WHEN ${hasRefund("payments")} THEN 1 ELSE 0 END), 0) AS refunded,
        COALESCE(SUM(CASE WHEN ${needsYou("payments")} THEN 1 ELSE 0 END), 0) AS needs_you,
        COALESCE(SUM(CASE WHEN ${waiting("payments")} THEN 1 ELSE 0 END), 0) AS waiting
       FROM payments WHERE ${where.join(" AND ")}`,
      ...params
    ).all<PaymentCountRow>()
  )
}

export const projectEvent = (db: D1Database, merchantId: MerchantId, event: PaymentEvent): Effect.Effect<void> =>
  run("payment_events.insert", () =>
    statement(
      db,
      `INSERT INTO payment_events (intent_id, sequence, event_id, merchant_id, tag, event_json, occurred_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (intent_id, sequence) DO NOTHING`,
      event.intentId,
      event.sequence,
      event.eventId,
      merchantId,
      event._tag,
      JSON.stringify(encodeEvent(event)),
      encodeTimestamp(event.occurredAt)
    ).run()
  )

export const listEvents = (
  db: D1Database,
  merchantId: MerchantId,
  limit: number,
  cursor?: string,
  q?: string
): Effect.Effect<ReadonlyArray<EventRow>> => {
  const params: Array<unknown> = [merchantId]
  const clauses: Array<string> = []
  if (cursor !== undefined) {
    clauses.push("event_id < ?")
    params.push(cursor)
  }
  const search = likeTerms(q ?? "").flatMap((term) => {
    params.push(term, term, term)
    return [contains("event_id"), contains("intent_id"), contains("event_json")]
  })
  if (search.length > 0) {
    clauses.push(`(${search.join(" OR ")})`)
  }
  const where = clauses.map((clause) => ` AND ${clause}`).join("")
  params.push(limit + 1)
  return all<EventRow>("payment_events.list", () =>
    statement(
      db,
      `SELECT * FROM payment_events WHERE merchant_id = ?${where} ORDER BY event_id DESC LIMIT ?`,
      ...params
    ).all<EventRow>()
  )
}

export const projectRefund = (
  db: D1Database,
  merchantId: MerchantId,
  refund: Refund
): Effect.Effect<void> => {
  const money = encodeMoney(refund.amount)
  return run("refunds.upsert", () =>
    statement(
      db,
      `INSERT INTO refunds (id, merchant_id, intent_id, state, amount_minor, currency, refund_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         state = excluded.state,
         refund_json = excluded.refund_json,
         updated_at = excluded.updated_at`,
      refund.id,
      merchantId,
      refund.intentId,
      refund.state,
      money.amount,
      money.currency,
      JSON.stringify(Schema.encodeSync(RefundSchema)(refund)),
      encodeTimestamp(refund.createdAt),
      encodeTimestamp(refund.updatedAt)
    ).run()
  )
}

export const refundRow = (db: D1Database, id: RefundId): Effect.Effect<RefundRow | undefined> =>
  first<RefundRow>("refunds.byId", () =>
    statement(db, "SELECT * FROM refunds WHERE id = ?", id).all<RefundRow>()
  )

export interface RefundCountRow {
  readonly all_count: number
  readonly succeeded: number
  readonly pending: number
  readonly failed: number
}

export const countRefunds = (
  db: D1Database,
  merchantId: MerchantId,
  mode: ApiKeyMode
): Effect.Effect<RefundCountRow | undefined> =>
  first<RefundCountRow>("refunds.counts", () =>
    statement(
      db,
      `SELECT
        COUNT(*) AS all_count,
        COALESCE(SUM(CASE WHEN state = 'succeeded' THEN 1 ELSE 0 END), 0) AS succeeded,
        COALESCE(SUM(CASE WHEN state = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
        COALESCE(SUM(CASE WHEN state = 'failed' THEN 1 ELSE 0 END), 0) AS failed
       FROM refunds r
       WHERE r.merchant_id = ?
         AND EXISTS (SELECT 1 FROM payments p WHERE p.id = r.intent_id AND ${inMode("p")})`,
      merchantId,
      mode
    ).all<RefundCountRow>()
  )

export const paymentRow = (
  db: D1Database,
  merchantId: MerchantId,
  id: PaymentId
): Effect.Effect<PaymentRow | undefined> =>
  first<PaymentRow>("payments.byId", () =>
    statement(db, "SELECT * FROM payments WHERE id = ? AND merchant_id = ?", id, merchantId).all<PaymentRow>()
  )

export const refundedMinorOf = (
  db: D1Database,
  merchantId: MerchantId,
  id: PaymentId
): Effect.Effect<string | null> =>
  Effect.map(
    first<{ readonly refunded_minor: string | null }>("payments.refunded", () =>
      statement(
        db,
        `SELECT ${refundedMinorColumn("payments")} AS refunded_minor FROM payments WHERE id = ? AND merchant_id = ?`,
        id,
        merchantId
      ).all<{ readonly refunded_minor: string | null }>()
    ),
    (row) => row?.refunded_minor ?? null
  )

export const aftermathOf = (
  db: D1Database,
  merchantId: MerchantId,
  id: PaymentId
): Effect.Effect<AftermathRow | undefined> =>
  first<AftermathRow>("payments.aftermath", () =>
    statement(
      db,
      `SELECT ${aftermathColumns("payments")} FROM payments WHERE id = ? AND merchant_id = ?`,
      id,
      merchantId
    ).all<AftermathRow>()
  )

/** For the receipt consumer, which acts for no key and so names no merchant. */
export const paymentRowById = (db: D1Database, id: PaymentId): Effect.Effect<PaymentRow | undefined> =>
  first<PaymentRow>("payments.byIdOnly", () =>
    statement(db, "SELECT * FROM payments WHERE id = ?", id).all<PaymentRow>()
  )

/** The money taken on one payment and when it first came in. */
export const paymentPaid = (
  db: D1Database,
  id: PaymentId
): Effect.Effect<{ readonly minor: string; readonly at: string } | undefined> =>
  first<{ readonly minor: string; readonly at: string }>("payment_events.paid", () =>
    statement(
      db,
      `SELECT CAST(SUM(CAST(json_extract(event_json, '$.amount.amount') AS INTEGER)) AS TEXT) AS minor,
              MIN(occurred_at) AS at
       FROM payment_events
       WHERE intent_id = ? AND tag IN ('payment_captured', 'payment_recovered')
       HAVING COUNT(*) > 0`,
      id
    ).all<{ readonly minor: string; readonly at: string }>()
  )
