import type { Effect} from "effect";
import { Schema } from "effect"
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
import { all, first, run, statement } from "./d1.ts"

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

export interface PaymentListFilter {
  readonly limit: number
  readonly cursor?: string | undefined
  readonly state?: PaymentState | undefined
  readonly connectorAccountId?: string | undefined
  readonly createdAfter?: string | undefined
  readonly createdBefore?: string | undefined
}

export const projectPayment = (db: D1Database, intent: PaymentIntent): Effect.Effect<void> => {
  const money = encodeMoney(intent.amount)
  const lastAttempt = intent.attempts.at(-1)
  return run("payments.upsert", () =>
    statement(
      db,
      `INSERT INTO payments
        (id, merchant_id, state, connector_account_id, amount_minor, currency, capture_mode, intent_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         state = excluded.state,
         connector_account_id = excluded.connector_account_id,
         intent_json = excluded.intent_json,
         updated_at = excluded.updated_at`,
      intent.id,
      intent.merchantId,
      intent.state,
      lastAttempt === undefined ? null : lastAttempt.connectorAccountId,
      money.amount,
      money.currency,
      intent.captureMode,
      JSON.stringify(encodeIntent(intent)),
      encodeTimestamp(intent.createdAt),
      encodeTimestamp(intent.updatedAt)
    ).run()
  )
}

export const listPayments = (
  db: D1Database,
  merchantId: MerchantId,
  filter: PaymentListFilter
): Effect.Effect<ReadonlyArray<PaymentRow>> => {
  const where: Array<string> = ["merchant_id = ?"]
  const params: Array<unknown> = [merchantId]
  if (filter.cursor !== undefined) {
    where.push("id < ?")
    params.push(filter.cursor)
  }
  if (filter.state !== undefined) {
    where.push("state = ?")
    params.push(filter.state)
  }
  if (filter.connectorAccountId !== undefined) {
    where.push("connector_account_id = ?")
    params.push(filter.connectorAccountId)
  }
  if (filter.createdAfter !== undefined) {
    where.push("created_at >= ?")
    params.push(filter.createdAfter)
  }
  if (filter.createdBefore !== undefined) {
    where.push("created_at <= ?")
    params.push(filter.createdBefore)
  }
  params.push(filter.limit + 1)
  return all<PaymentRow>("payments.list", () =>
    statement(
      db,
      `SELECT * FROM payments WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`,
      ...params
    ).all<PaymentRow>()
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
  cursor?: string
): Effect.Effect<ReadonlyArray<EventRow>> => {
  const params: Array<unknown> = [merchantId]
  const cursorClause = cursor === undefined ? "" : " AND event_id < ?"
  if (cursor !== undefined) {
    params.push(cursor)
  }
  params.push(limit + 1)
  return all<EventRow>("payment_events.list", () =>
    statement(
      db,
      `SELECT * FROM payment_events WHERE merchant_id = ?${cursorClause} ORDER BY event_id DESC LIMIT ?`,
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

export const paymentRow = (
  db: D1Database,
  merchantId: MerchantId,
  id: PaymentId
): Effect.Effect<PaymentRow | undefined> =>
  first<PaymentRow>("payments.byId", () =>
    statement(db, "SELECT * FROM payments WHERE id = ? AND merchant_id = ?", id, merchantId).all<PaymentRow>()
  )
