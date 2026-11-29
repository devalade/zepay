import { Effect, Option, Schema } from "effect"
import type { AnalyticsOverview } from "@zepay/api-spec"
import {
  ConnectorAccountId as ConnectorAccountIdSchema,
  ConnectorError,
  Money as MoneySchema,
  toPublicCode
} from "@zepay/domain"
import type { MerchantId } from "@zepay/domain"
import { all, statement } from "../db/d1.ts"

export interface OverviewWindow {
  readonly from: string
  readonly to: string
}

interface CurrencyRow {
  readonly currency: string
  readonly intents: number
  readonly authorized: number
  readonly authorized_minor: string
}

interface AttemptRow {
  readonly account: string | null
  readonly result: string | null
  readonly count: number
}

interface ErrorRow {
  readonly error_json: string
  readonly count: number
}

const decodeMoney = Schema.decodeUnknownSync(MoneySchema)
const decodeAccountId = Schema.decodeUnknownSync(ConnectorAccountIdSchema)
const decodeError = Schema.decodeUnknownOption(Schema.fromJsonString(ConnectorError))

const authorizedResults = "('authorized', 'captured')"

// An intent counts as authorized when any of its attempts authorized or
// captured. The subquery reads the stored event JSON because the projections
// keep the last attempt only, and a retried payment's first decline must not
// subtract from its authorization.
const intentsByCurrency = (
  db: D1Database,
  merchantId: MerchantId,
  window: OverviewWindow
): Effect.Effect<ReadonlyArray<CurrencyRow>> =>
  all<CurrencyRow>("analytics.intents", () =>
    statement(
      db,
      `WITH authorized AS (
         SELECT DISTINCT e.intent_id AS intent_id
         FROM payment_events e
         WHERE e.merchant_id = ? AND e.tag = 'attempt_recorded'
           AND json_extract(e.event_json, '$.attempt.result') IN ${authorizedResults}
       )
       SELECT p.currency AS currency,
              COUNT(*) AS intents,
              SUM(CASE WHEN a.intent_id IS NULL THEN 0 ELSE 1 END) AS authorized,
              CAST(COALESCE(SUM(CASE WHEN a.intent_id IS NULL THEN 0 ELSE CAST(p.amount_minor AS INTEGER) END), 0) AS TEXT) AS authorized_minor
       FROM payments p
       LEFT JOIN authorized a ON a.intent_id = p.id
       WHERE p.merchant_id = ? AND p.created_at >= ? AND p.created_at <= ?
       GROUP BY p.currency
       ORDER BY p.currency`,
      merchantId,
      merchantId,
      window.from,
      window.to
    ).all<CurrencyRow>()
  )

const attemptsByConnector = (
  db: D1Database,
  merchantId: MerchantId,
  window: OverviewWindow
): Effect.Effect<ReadonlyArray<AttemptRow>> =>
  all<AttemptRow>("analytics.connectors", () =>
    statement(
      db,
      `SELECT json_extract(event_json, '$.attempt.connectorAccountId') AS account,
              json_extract(event_json, '$.attempt.result') AS result,
              COUNT(*) AS count
       FROM payment_events
       WHERE merchant_id = ? AND tag = 'attempt_recorded' AND occurred_at >= ? AND occurred_at <= ?
       GROUP BY account, result`,
      merchantId,
      window.from,
      window.to
    ).all<AttemptRow>()
  )

const errorsByCode = (
  db: D1Database,
  merchantId: MerchantId,
  window: OverviewWindow
): Effect.Effect<ReadonlyArray<ErrorRow>> =>
  all<ErrorRow>("analytics.errors", () =>
    statement(
      db,
      `SELECT json_extract(event_json, '$.attempt.error') AS error_json, COUNT(*) AS count
       FROM payment_events
       WHERE merchant_id = ? AND tag = 'attempt_recorded'
         AND occurred_at >= ? AND occurred_at <= ?
         AND json_extract(event_json, '$.attempt.error') IS NOT NULL
       GROUP BY error_json`,
      merchantId,
      window.from,
      window.to
    ).all<ErrorRow>()
  )

const codeOf = (errorJson: string): string =>
  Option.match(decodeError(errorJson), { onNone: () => "unknown_error", onSome: toPublicCode })

/**
 * Reads D1, not Analytics Engine. Analytics Engine's only read path is the SQL
 * HTTP API, which needs an account id and token this worker does not hold, so
 * the overview aggregates the payment_events read model: attempts by result for
 * the rates, and payments joined to authorized attempts for the money.
 */
export const overview = Effect.fn("analytics.overview")(function* (
  db: D1Database,
  merchantId: MerchantId,
  window: OverviewWindow
): Effect.fn.Return<Omit<AnalyticsOverview, "window">> {
  const currencyRows = yield* intentsByCurrency(db, merchantId, window)
  const attemptRows = yield* attemptsByConnector(db, merchantId, window)
  const errorRows = yield* errorsByCode(db, merchantId, window)

  const totals = currencyRows.reduce(
    (sum, row) => ({ intents: sum.intents + row.intents, authorized: sum.authorized + row.authorized }),
    { intents: 0, authorized: 0 }
  )

  const perConnector = new Map<string, { attempts: number; authorized: number }>()
  for (const row of attemptRows) {
    if (row.account === null) {
      continue
    }
    const entry = perConnector.get(row.account) ?? { attempts: 0, authorized: 0 }
    entry.attempts += row.count
    if (row.result === "authorized" || row.result === "captured") {
      entry.authorized += row.count
    }
    perConnector.set(row.account, entry)
  }

  const perError = new Map<string, number>()
  for (const row of errorRows) {
    const code = codeOf(row.error_json)
    perError.set(code, (perError.get(code) ?? 0) + row.count)
  }

  return {
    payments: totals.intents,
    authorized: totals.authorized,
    authorizationRate: totals.intents === 0 ? 0 : totals.authorized / totals.intents,
    volume: currencyRows.map((row) =>
      decodeMoney({ currency: row.currency, amount: row.authorized_minor })
    ),
    byConnector: [...perConnector.entries()]
      .map(([account, entry]) => ({
        connectorAccountId: decodeAccountId(account),
        payments: entry.attempts,
        authorizationRate: entry.attempts === 0 ? 0 : entry.authorized / entry.attempts
      }))
      .toSorted((left, right) =>
        right.payments - left.payments ||
        (left.connectorAccountId < right.connectorAccountId ? -1 : 1)
      ),
    byErrorClass: [...perError.entries()]
      .map(([code, count]) => ({ code, count }))
      .toSorted((left, right) => right.count - left.count || (left.code < right.code ? -1 : 1))
  }
})
