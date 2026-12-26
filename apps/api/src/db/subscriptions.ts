import type { ApiKeyMode } from "@zepay/api-spec"
import { DateTime, Schema } from "effect"
import type { Effect } from "effect"
import {
  CurrencyCode,
  MerchantId,
  makeMoney,
  PaymentId,
  PriceId,
  PriceInterval,
  ProductId,
  SubscriptionId,
  SubscriptionMethodKind,
  SubscriptionPeriodState,
  SubscriptionState,
  Timestamp,
  RenewalAttemptState,
  RenewalReminderKind,
  TokenId,
  PaymentState
} from "@zepay/domain"
import type {
  RenewalAttempt,
  RenewalReminder,
  Subscription,
  SubscriptionPeriod,
  SubscriptionRecord
} from "@zepay/domain"
import type { SubscriptionPayment, SubscriptionView } from "@zepay/api-spec"
import { all, contains, first, run, statement } from "./d1.ts"
import { coverColumn } from "./catalog.ts"

export interface SubscriptionRow {
  readonly id: string
  readonly merchant_id: string
  readonly product_id: string
  readonly price_id: string
  readonly subscriber_email: string
  readonly state: string
  readonly amount_minor: string
  readonly currency: string
  readonly interval: string
  readonly anchor_at: string
  readonly current_period_start: string
  readonly current_period_end: string
  readonly period_index: number
  readonly cancel_at_period_end: number
  readonly method_kind: string
  readonly card_token: string | null
  readonly first_payment_id: string | null
  readonly grace_ends_at: string | null
  readonly last_renewal_at: string | null
  readonly created_at: string
  readonly updated_at: string
}

export interface SubscriptionPeriodRow {
  readonly subscription_id: string
  readonly period_index: number
  readonly start_at: string
  readonly end_at: string
  readonly state: string
  readonly payment_id: string | null
}

export interface SubscriptionRenewalRow {
  readonly id: string
  readonly subscription_id: string
  readonly period_index: number
  readonly attempt: number
  readonly state: string
  readonly payment_id: string | null
  readonly error_code: string | null
  readonly created_at: string
}

export interface SubscriptionReminderRow {
  readonly subscription_id: string
  readonly period_index: number
  readonly kind: string
  readonly sent_at: string
}

const decodeSubscriptionId = Schema.decodeUnknownSync(SubscriptionId)
const decodeTokenId = Schema.decodeUnknownSync(TokenId)
const decodeMerchantId = Schema.decodeUnknownSync(MerchantId)
const decodeProductId = Schema.decodeUnknownSync(ProductId)
const decodePriceId = Schema.decodeUnknownSync(PriceId)
const decodePaymentId = Schema.decodeUnknownSync(PaymentId)
const decodeInterval = Schema.decodeUnknownSync(PriceInterval)
const decodeState = Schema.decodeUnknownSync(SubscriptionState)
const decodeMethod = Schema.decodeUnknownSync(SubscriptionMethodKind)
const decodeTimestamp = Schema.decodeUnknownSync(Timestamp)
const decodeCurrency = Schema.decodeUnknownSync(CurrencyCode)
const decodePeriodState = Schema.decodeUnknownSync(SubscriptionPeriodState)
const decodeRenewalState = Schema.decodeUnknownSync(RenewalAttemptState)
const decodeReminderKind = Schema.decodeUnknownSync(RenewalReminderKind)

export const subscriptionOf = (row: SubscriptionRow): Subscription => {
  const base = {
    id: decodeSubscriptionId(row.id),
    merchantId: decodeMerchantId(row.merchant_id),
    productId: decodeProductId(row.product_id),
    priceId: decodePriceId(row.price_id),
    subscriberEmail: row.subscriber_email,
    state: decodeState(row.state),
    amount: makeMoney(BigInt(row.amount_minor), decodeCurrency(row.currency)),
    interval: decodeInterval(row.interval),
    anchorAt: decodeTimestamp(row.anchor_at),
    currentPeriodStart: decodeTimestamp(row.current_period_start),
    currentPeriodEnd: decodeTimestamp(row.current_period_end),
    periodIndex: row.period_index,
    cancelAtPeriodEnd: row.cancel_at_period_end === 1,
    methodKind: decodeMethod(row.method_kind),
    createdAt: decodeTimestamp(row.created_at),
    updatedAt: decodeTimestamp(row.updated_at)
  }
  const withToken =
    row.card_token === null ? base : { ...base, cardToken: decodeTokenId(row.card_token) }
  const withPayment =
    row.first_payment_id === null
      ? withToken
      : { ...withToken, firstPaymentId: decodePaymentId(row.first_payment_id) }
  const withGrace =
    row.grace_ends_at === null
      ? withPayment
      : { ...withPayment, graceEndsAt: decodeTimestamp(row.grace_ends_at) }
  return row.last_renewal_at === null
    ? withGrace
    : { ...withGrace, lastRenewalAt: decodeTimestamp(row.last_renewal_at) }
}

export const periodOf = (row: SubscriptionPeriodRow): SubscriptionPeriod => {
  const base = {
    subscriptionId: decodeSubscriptionId(row.subscription_id),
    index: row.period_index,
    startAt: decodeTimestamp(row.start_at),
    endAt: decodeTimestamp(row.end_at),
    state: decodePeriodState(row.state)
  }
  return row.payment_id === null
    ? base
    : { ...base, paymentId: decodePaymentId(row.payment_id) }
}

export const renewalOf = (row: SubscriptionRenewalRow): RenewalAttempt => {
  const base = {
    id: row.id,
    subscriptionId: decodeSubscriptionId(row.subscription_id),
    periodIndex: row.period_index,
    attempt: row.attempt,
    state: decodeRenewalState(row.state),
    createdAt: decodeTimestamp(row.created_at)
  }
  const withPayment =
    row.payment_id === null ? base : { ...base, paymentId: decodePaymentId(row.payment_id) }
  return row.error_code === null ? withPayment : { ...withPayment, errorCode: row.error_code }
}

export const reminderOf = (row: SubscriptionReminderRow): RenewalReminder => ({
  subscriptionId: decodeSubscriptionId(row.subscription_id),
  periodIndex: row.period_index,
  kind: decodeReminderKind(row.kind),
  sentAt: decodeTimestamp(row.sent_at)
})

export const findSubscriptionRow = (
  db: D1Database,
  merchantId: MerchantId,
  mode: ApiKeyMode,
  id: SubscriptionId
): Effect.Effect<SubscriptionRow | undefined> =>
  first<SubscriptionRow>("subscriptions.byId", () =>
    statement(
      db,
      `SELECT s.* FROM subscriptions s JOIN products pr ON pr.id = s.product_id
       WHERE s.id = ? AND s.merchant_id = ? AND pr.mode = ?`,
      id,
      merchantId,
      mode
    ).all<SubscriptionRow>()
  )

export const findSubscriptionRowById = (
  db: D1Database,
  id: SubscriptionId
): Effect.Effect<SubscriptionRow | undefined> =>
  first<SubscriptionRow>("subscriptions.byIdOnly", () =>
    statement(db, "SELECT * FROM subscriptions WHERE id = ?", id).all<SubscriptionRow>()
  )

export const findSubscriptionRowByPayment = (
  db: D1Database,
  paymentId: PaymentId
): Effect.Effect<SubscriptionRow | undefined> =>
  first<SubscriptionRow>("subscriptions.byPayment", () =>
    statement(
      db,
      `SELECT DISTINCT s.* FROM subscriptions s
       LEFT JOIN subscription_periods p ON p.subscription_id = s.id
       LEFT JOIN subscription_renewals r ON r.subscription_id = s.id
       WHERE s.first_payment_id = ? OR p.payment_id = ? OR r.payment_id = ?
       LIMIT 1`,
      paymentId,
      paymentId,
      paymentId
    ).all<SubscriptionRow>()
  )

export interface SubscriptionViewRow extends SubscriptionRow {
  readonly product_name: string
  readonly product_image_url: string | null
}

const viewSelect = `SELECT s.*, pr.name AS product_name, ${coverColumn("pr")} AS product_image_url
  FROM subscriptions s JOIN products pr ON pr.id = s.product_id`

export const subscriptionViewOf = (row: SubscriptionViewRow): SubscriptionView => ({
  ...subscriptionOf(row),
  product:
    row.product_image_url === null
      ? { name: row.product_name }
      : { name: row.product_name, imageUrl: row.product_image_url }
})

export const findSubscriptionViewRow = (
  db: D1Database,
  merchantId: MerchantId,
  mode: ApiKeyMode,
  id: SubscriptionId
): Effect.Effect<SubscriptionViewRow | undefined> =>
  first<SubscriptionViewRow>("subscriptions.viewById", () =>
    statement(db, `${viewSelect} WHERE s.id = ? AND s.merchant_id = ? AND pr.mode = ?`, id, merchantId, mode).all<SubscriptionViewRow>()
  )

export interface SubscriptionSearch {
  readonly mode: ApiKeyMode
  readonly q?: string | undefined
  readonly productId?: string | undefined
}

/** The filters the list and its counts share. Reads `subscriptions s` joined to `products pr`. */
const whereOf = (merchantId: MerchantId, filter: SubscriptionSearch) => {
  const where: Array<string> = ["s.merchant_id = ?", "pr.mode = ?"]
  const params: Array<unknown> = [merchantId, filter.mode]
  const term = filter.q?.trim() ?? ""
  if (term !== "") {
    where.push(`(${contains("s.subscriber_email")} OR ${contains("pr.name")})`)
    params.push(term, term)
  }
  if (filter.productId !== undefined) {
    where.push("s.product_id = ?")
    params.push(filter.productId)
  }
  return { where, params }
}

export const listSubscriptionRows = (
  db: D1Database,
  merchantId: MerchantId,
  filter: SubscriptionSearch & {
    /** Without one, every subscription whose first payment succeeded. */
    readonly state?: SubscriptionState | undefined
    readonly cursor?: string | undefined
  },
  limit: number
): Effect.Effect<ReadonlyArray<SubscriptionViewRow>> => {
  const { where, params } = whereOf(merchantId, filter)
  if (filter.state === undefined) {
    where.push("s.state <> 'incomplete'")
  } else {
    where.push("s.state = ?")
    params.push(filter.state)
  }
  if (filter.cursor !== undefined) {
    where.push("s.id < ?")
    params.push(filter.cursor)
  }
  return all<SubscriptionViewRow>("subscriptions.list", () =>
    statement(
      db,
      `${viewSelect} WHERE ${where.join(" AND ")} ORDER BY s.id DESC LIMIT ?`,
      ...params,
      limit
    ).all<SubscriptionViewRow>()
  )
}

export interface SubscriptionPaymentRow {
  readonly id: string
  readonly period_index: number
  readonly state: string
  readonly amount_minor: string
  readonly currency: string
  readonly created_at: string
}

const decodePaymentState = Schema.decodeUnknownSync(PaymentState)

export const subscriptionPaymentOf = (row: SubscriptionPaymentRow): SubscriptionPayment => ({
  paymentId: decodePaymentId(row.id),
  periodIndex: row.period_index,
  state: decodePaymentState(row.state),
  amount: makeMoney(BigInt(row.amount_minor), decodeCurrency(row.currency)),
  createdAt: decodeTimestamp(row.created_at)
})

/**
 * Newest first. A payment names its subscription; one that paid a period says
 * which, a renewal that did not pay names the period it was for, and the rest
 * is the first period.
 */
export const subscriptionPaymentRows = (
  db: D1Database,
  subscription: SubscriptionRow
): Effect.Effect<ReadonlyArray<SubscriptionPaymentRow>> =>
  all<SubscriptionPaymentRow>("subscriptions.payments", () =>
    statement(
      db,
      `SELECT p.id, p.state, p.amount_minor, p.currency, p.created_at,
              COALESCE(
                (SELECT period_index FROM subscription_periods sp WHERE sp.subscription_id = ? AND sp.payment_id = p.id),
                CAST(json_extract(p.intent_json, '$.metadata.renewal_period') AS INTEGER),
                1
              ) AS period_index
       FROM payments p
       WHERE p.merchant_id = ? AND (json_extract(p.intent_json, '$.metadata.subscription_id') = ? OR p.id = ?)
       ORDER BY p.created_at DESC, p.id DESC`,
      subscription.id,
      subscription.merchant_id,
      subscription.id,
      subscription.first_payment_id
    ).all<SubscriptionPaymentRow>()
  )

export interface SubscriptionCounts {
  readonly all: number
  readonly active: number
  readonly pastDue: number
  readonly canceling: number
  readonly ended: number
}

interface CountRow {
  readonly state: string
  readonly count: number
}

export const subscriptionCountRows = (
  db: D1Database,
  merchantId: MerchantId,
  filter: SubscriptionSearch
): Effect.Effect<ReadonlyArray<CountRow>> => {
  const { where, params } = whereOf(merchantId, filter)
  return all<CountRow>("subscriptions.counts", () =>
    statement(
      db,
      `SELECT s.state, COUNT(*) AS count
       FROM subscriptions s JOIN products pr ON pr.id = s.product_id
       WHERE ${where.join(" AND ")}
       GROUP BY s.state`,
      ...params
    ).all<CountRow>()
  )
}

interface MrrRow {
  readonly currency: string
  readonly amount_minor: string
  readonly subscriptions: number
}

/**
 * Recurring revenue in the currency that holds the most paying subscriptions.
 * A merchant with no active subscription has an MRR of zero in its main
 * currency, which the caller supplies.
 */
export const mrrRows = (
  db: D1Database,
  merchantId: MerchantId,
  filter: SubscriptionSearch
): Effect.Effect<ReadonlyArray<MrrRow>> => {
  const { where, params } = whereOf(merchantId, filter)
  return all<MrrRow>("subscriptions.mrr", () =>
    statement(
      db,
      `SELECT s.currency, SUM(CAST(s.amount_minor AS INTEGER)) AS amount_minor, COUNT(*) AS subscriptions
       FROM subscriptions s JOIN products pr ON pr.id = s.product_id
       WHERE ${where.join(" AND ")} AND s.state IN ('active', 'canceling')
       GROUP BY s.currency
       ORDER BY subscriptions DESC, amount_minor DESC`,
      ...params
    ).all<MrrRow>()
  )
}

export const subscriptionPeriodsOf = (
  db: D1Database,
  id: SubscriptionId
): Effect.Effect<ReadonlyArray<SubscriptionPeriodRow>> =>
  all<SubscriptionPeriodRow>("subscriptions.periods", () =>
    statement(
      db,
      "SELECT * FROM subscription_periods WHERE subscription_id = ? ORDER BY period_index ASC",
      id
    ).all<SubscriptionPeriodRow>()
  )

export const subscriptionRenewalsOf = (
  db: D1Database,
  id: SubscriptionId
): Effect.Effect<ReadonlyArray<SubscriptionRenewalRow>> =>
  all<SubscriptionRenewalRow>("subscriptions.renewals", () =>
    statement(
      db,
      "SELECT * FROM subscription_renewals WHERE subscription_id = ? ORDER BY created_at ASC",
      id
    ).all<SubscriptionRenewalRow>()
  )

const ts = (value: Timestamp): string => DateTime.formatIso(value)

const subscriptionValues = (subscription: Subscription): ReadonlyArray<unknown> => [
  subscription.id,
  subscription.merchantId,
  subscription.productId,
  subscription.priceId,
  subscription.subscriberEmail,
  subscription.state,
  subscription.amount.amount.toString(),
  subscription.amount.currency,
  subscription.interval,
  ts(subscription.anchorAt),
  ts(subscription.currentPeriodStart),
  ts(subscription.currentPeriodEnd),
  subscription.periodIndex,
  subscription.cancelAtPeriodEnd ? 1 : 0,
  subscription.methodKind,
  subscription.cardToken ?? null,
  subscription.firstPaymentId ?? null,
  subscription.graceEndsAt === undefined ? null : ts(subscription.graceEndsAt),
  subscription.lastRenewalAt === undefined ? null : ts(subscription.lastRenewalAt),
  ts(subscription.createdAt),
  ts(subscription.updatedAt)
]

/**
 * The read model is written after the Durable Object commits, in one batch,
 * so a list never reads a new subscription state beside old periods.
 */
export const projectSubscription = (
  db: D1Database,
  record: SubscriptionRecord
): Effect.Effect<void> =>
  run("subscriptions.project", () =>
    db.batch([
      statement(
        db,
        `INSERT INTO subscriptions
           (id, merchant_id, product_id, price_id, subscriber_email, state, amount_minor, currency,
            interval, anchor_at, current_period_start, current_period_end, period_index,
            cancel_at_period_end, method_kind, card_token, first_payment_id, grace_ends_at,
            last_renewal_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           state = excluded.state,
           interval = excluded.interval,
           anchor_at = excluded.anchor_at,
           current_period_start = excluded.current_period_start,
           current_period_end = excluded.current_period_end,
           period_index = excluded.period_index,
           cancel_at_period_end = excluded.cancel_at_period_end,
           card_token = excluded.card_token,
           first_payment_id = excluded.first_payment_id,
           grace_ends_at = excluded.grace_ends_at,
           last_renewal_at = excluded.last_renewal_at,
           updated_at = excluded.updated_at`,
        ...subscriptionValues(record.subscription)
      ),
      ...record.periods.map((period) =>
        statement(
          db,
          `INSERT INTO subscription_periods
             (subscription_id, period_index, start_at, end_at, state, payment_id)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (subscription_id, period_index) DO UPDATE SET
             state = excluded.state,
             payment_id = excluded.payment_id`,
          period.subscriptionId,
          period.index,
          ts(period.startAt),
          ts(period.endAt),
          period.state,
          period.paymentId ?? null
        )
      ),
      ...record.renewals.map((renewal) =>
        statement(
          db,
          `INSERT INTO subscription_renewals
             (id, subscription_id, period_index, attempt, state, payment_id, error_code, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET
             state = excluded.state,
             payment_id = excluded.payment_id,
             error_code = excluded.error_code`,
          renewal.id,
          renewal.subscriptionId,
          renewal.periodIndex,
          renewal.attempt,
          renewal.state,
          renewal.paymentId ?? null,
          renewal.errorCode ?? null,
          ts(renewal.createdAt)
        )
      ),
      ...record.reminders.map((reminder) =>
        statement(
          db,
          `INSERT INTO subscription_reminders (subscription_id, period_index, kind, sent_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (subscription_id, period_index, kind) DO UPDATE SET sent_at = excluded.sent_at`,
          reminder.subscriptionId,
          reminder.periodIndex,
          reminder.kind,
          ts(reminder.sentAt)
        )
      )
    ])
  )

/**
 * Card renewals whose paid period has ended. The workflow retries only what
 * this list returns, so a renewal already in flight is not charged twice.
 */
export const dueCardRenewalRows = (
  db: D1Database,
  now: string,
  limit: number
): Effect.Effect<ReadonlyArray<SubscriptionRow>> =>
  all<SubscriptionRow>("subscriptions.dueCard", () =>
    statement(
      db,
      `SELECT * FROM subscriptions
       WHERE state IN ('active', 'past_due') AND method_kind = 'card' AND current_period_end <= ?
       ORDER BY current_period_end ASC LIMIT ?`,
      now,
      limit
    ).all<SubscriptionRow>()
  )

export const dueReminderRows = (
  db: D1Database,
  now: string,
  until: string,
  kind: RenewalReminderKind,
  limit: number
): Effect.Effect<ReadonlyArray<SubscriptionRow>> =>
  all<SubscriptionRow>("subscriptions.dueReminders", () =>
    statement(
      db,
      `SELECT s.* FROM subscriptions s
       WHERE s.state IN ('active', 'past_due') AND s.method_kind <> 'card'
         AND s.current_period_end <= ?
         ${kind === "before_due" ? "AND s.current_period_end > ?" : ""}
         AND NOT EXISTS (
           SELECT 1 FROM subscription_reminders r
           WHERE r.subscription_id = s.id AND r.period_index = s.period_index AND r.kind = ?
         )
       ORDER BY s.current_period_end ASC LIMIT ?`,
      kind === "before_due" ? until : now,
      ...(kind === "before_due" ? [now] : []),
      kind,
      limit
    ).all<SubscriptionRow>()
  )

/**
 * Non-card subscriptions whose renewal link is still payable inside the grace
 * period. Their recovery is another link, so the sweep keeps them in view.
 */
export const dueNonCardRecoveryRows = (
  db: D1Database,
  now: string,
  limit: number
): Effect.Effect<ReadonlyArray<SubscriptionRow>> =>
  all<SubscriptionRow>("subscriptions.recoveryLinks", () =>
    statement(
      db,
      `SELECT * FROM subscriptions
       WHERE state IN ('active', 'past_due') AND method_kind <> 'card'
         AND current_period_end <= ?
         AND (grace_ends_at IS NULL OR grace_ends_at > ?)
       ORDER BY current_period_end ASC LIMIT ?`,
      now,
      now,
      limit
    ).all<SubscriptionRow>()
  )

export const dueCancelingRows = (
  db: D1Database,
  now: string,
  limit: number
): Effect.Effect<ReadonlyArray<SubscriptionRow>> =>
  all<SubscriptionRow>("subscriptions.dueCanceling", () =>
    statement(
      db,
      `SELECT * FROM subscriptions
       WHERE state = 'canceling' AND current_period_end <= ?
       ORDER BY current_period_end ASC LIMIT ?`,
      now,
      limit
    ).all<SubscriptionRow>()
  )

export const dueGraceExpiryRows = (
  db: D1Database,
  now: string,
  limit: number
): Effect.Effect<ReadonlyArray<SubscriptionRow>> =>
  all<SubscriptionRow>("subscriptions.graceExpiry", () =>
    statement(
      db,
      `SELECT * FROM subscriptions
       WHERE state = 'past_due' AND grace_ends_at IS NOT NULL AND grace_ends_at <= ?
       ORDER BY grace_ends_at ASC LIMIT ?`,
      now,
      limit
    ).all<SubscriptionRow>()
  )

/** What a renewal takes over from the first payment: the user and the mode. */
export const firstPaymentFacts = (db: D1Database, id: SubscriptionId) =>
  first<{ readonly user_id: string | null; readonly key_mode: string | null }>("subscriptions.firstPayment", () =>
    statement(
      db,
      `SELECT p.user_id AS user_id, p.key_mode AS key_mode
         FROM subscriptions s JOIN payments p ON p.id = s.first_payment_id AND p.merchant_id = s.merchant_id
        WHERE s.id = ?`,
      id
    ).all<{ user_id: string | null; key_mode: string | null }>()
  )
