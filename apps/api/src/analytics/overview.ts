import { Effect, Option, Schema } from "effect"
import { PaymentMethodFilter } from "@zepay/api-spec"
import type { AnalyticsOverview, ApiKeyMode } from "@zepay/api-spec"
import {
  ConnectorAccountId as ConnectorAccountIdSchema,
  ConnectorError,
  CurrencyCode as CurrencyCodeSchema,
  Money as MoneySchema,
  makeMoney,
  toPublicCode
} from "@zepay/domain"
import type { MerchantId } from "@zepay/domain"
import { all, statement } from "../db/d1.ts"
import { inMode, methodColumn, takenByPayment } from "../db/payments.ts"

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

interface VolumeRow {
  readonly day: string
  readonly currency: string
  readonly method: string | null
  readonly payments: number
  readonly volume_minor: string
}

interface AttemptRow {
  readonly account: string | null
  readonly result: string | null
  readonly network_token: number | null
  readonly count: number
}

interface ErrorRow {
  readonly error_json: string
  readonly count: number
}

interface CostRow {
  readonly account: string | null
  readonly currency: string
  readonly approvals: number
  readonly volume_minor: string
  readonly fee_minor: string
  readonly estimated: number
  readonly reported: number
}

interface RecoveredRow {
  readonly currency: string
  readonly recovered_minor: string
}

interface CostTotals {
  readonly connectorAccountId: string
  readonly currency: string
  readonly approvals: number
  readonly volumeMinor: bigint
  readonly feeMinor: bigint
  readonly estimated: number
  readonly reported: number
}

const decodeMoney = Schema.decodeUnknownSync(MoneySchema)
const decodeAccountId = Schema.decodeUnknownSync(ConnectorAccountIdSchema)
const decodeMethod = Schema.decodeUnknownOption(PaymentMethodFilter)
const decodeError = Schema.decodeUnknownOption(Schema.fromJsonString(ConnectorError))

const authorizedResults = "('authorized', 'captured')"

const eventInMode = `intent_id IN (SELECT p.id FROM payments p WHERE ${inMode("p")})`

// An intent counts as authorized when any of its attempts authorized or
// captured. The subquery reads the stored event JSON because the projections
// keep the last attempt only, and a retried payment's first decline must not
// subtract from its authorization.
const intentsByCurrency = (
  db: D1Database,
  merchantId: MerchantId,
  mode: ApiKeyMode,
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
       WHERE p.merchant_id = ? AND ${inMode("p")} AND p.created_at >= ? AND p.created_at <= ?
       GROUP BY p.currency
       ORDER BY p.currency`,
      merchantId,
      merchantId,
      mode,
      window.from,
      window.to
    ).all<CurrencyRow>()
  )

// Money taken from shoppers. A payment that is approved and still held is not
// money in, and a part capture counts for the part.
const takenVolume = (
  db: D1Database,
  merchantId: MerchantId,
  mode: ApiKeyMode,
  window: OverviewWindow
): Effect.Effect<ReadonlyArray<VolumeRow>> =>
  all<VolumeRow>("analytics.volume", () =>
    statement(
      db,
      `WITH ${takenByPayment}
       SELECT substr(p.created_at, 1, 10) AS day,
              p.currency AS currency,
              ${methodColumn("p")} AS method,
              COUNT(*) AS payments,
              CAST(SUM(t.minor) AS TEXT) AS volume_minor
       FROM payments p
       JOIN taken t ON t.intent_id = p.id
       WHERE p.merchant_id = ? AND ${inMode("p")} AND p.created_at >= ? AND p.created_at <= ?
       GROUP BY day, p.currency, method
       ORDER BY day, p.currency, method`,
      merchantId,
      merchantId,
      mode,
      window.from,
      window.to
    ).all<VolumeRow>()
  )

const attemptsByConnector = (
  db: D1Database,
  merchantId: MerchantId,
  mode: ApiKeyMode,
  window: OverviewWindow
): Effect.Effect<ReadonlyArray<AttemptRow>> =>
  all<AttemptRow>("analytics.connectors", () =>
    statement(
      db,
      `SELECT json_extract(event_json, '$.attempt.connectorAccountId') AS account,
              json_extract(event_json, '$.attempt.result') AS result,
              json_extract(event_json, '$.attempt.networkToken') AS network_token,
              COUNT(*) AS count
       FROM payment_events
       WHERE merchant_id = ? AND ${eventInMode} AND tag = 'attempt_recorded' AND occurred_at >= ? AND occurred_at <= ?
       GROUP BY account, result, network_token`,
      merchantId,
      mode,
      window.from,
      window.to
    ).all<AttemptRow>()
  )

const errorsByCode = (
  db: D1Database,
  merchantId: MerchantId,
  mode: ApiKeyMode,
  window: OverviewWindow
): Effect.Effect<ReadonlyArray<ErrorRow>> =>
  all<ErrorRow>("analytics.errors", () =>
    statement(
      db,
      `SELECT json_extract(event_json, '$.attempt.error') AS error_json, COUNT(*) AS count
       FROM payment_events
       WHERE merchant_id = ? AND ${eventInMode} AND tag = 'attempt_recorded'
         AND occurred_at >= ? AND occurred_at <= ?
         AND json_extract(event_json, '$.attempt.error') IS NOT NULL
       GROUP BY error_json`,
      merchantId,
      mode,
      window.from,
      window.to
    ).all<ErrorRow>()
  )

const costsByConnector = (
  db: D1Database,
  merchantId: MerchantId,
  mode: ApiKeyMode,
  window: OverviewWindow
): Effect.Effect<ReadonlyArray<CostRow>> =>
  all<CostRow>("analytics.costs", () =>
    statement(
      db,
      `SELECT json_extract(e.event_json, '$.attempt.connectorAccountId') AS account,
              p.currency AS currency,
              SUM(CASE WHEN json_extract(e.event_json, '$.attempt.result') IN ${authorizedResults} THEN 1 ELSE 0 END) AS approvals,
              CAST(COALESCE(SUM(
                CASE WHEN json_extract(e.event_json, '$.attempt.result') IN ${authorizedResults}
                  THEN CAST(p.amount_minor AS INTEGER) ELSE 0 END
              ), 0) AS TEXT) AS volume_minor,
              CAST(COALESCE(SUM(
                CASE WHEN json_extract(e.event_json, '$.attempt.fee.source') IN ('reported', 'estimated')
                  THEN CAST(json_extract(e.event_json, '$.attempt.fee.amount.amount') AS INTEGER)
                  ELSE 0 END
              ), 0) AS TEXT) AS fee_minor,
              SUM(CASE WHEN json_extract(e.event_json, '$.attempt.fee.source') = 'estimated' THEN 1 ELSE 0 END) AS estimated,
              SUM(CASE WHEN json_extract(e.event_json, '$.attempt.fee.source') = 'reported' THEN 1 ELSE 0 END) AS reported
       FROM payment_events e
       JOIN payments p ON p.id = e.intent_id AND p.merchant_id = e.merchant_id
       WHERE e.merchant_id = ? AND ${inMode("p")} AND e.tag = 'attempt_recorded'
         AND e.occurred_at >= ? AND e.occurred_at <= ?
       GROUP BY account, currency`,
      merchantId,
      mode,
      window.from,
      window.to
    ).all<CostRow>()
  )

const recoveredByCurrency = (
  db: D1Database,
  merchantId: MerchantId,
  mode: ApiKeyMode,
  window: OverviewWindow
): Effect.Effect<ReadonlyArray<RecoveredRow>> =>
  all<RecoveredRow>("analytics.recovered", () =>
    statement(
      db,
      `SELECT p.currency AS currency,
              CAST(COALESCE(SUM(CAST(json_extract(e.event_json, '$.amount.amount') AS INTEGER)), 0) AS TEXT) AS recovered_minor
       FROM payment_events e
       JOIN payments p ON p.id = e.intent_id AND p.merchant_id = e.merchant_id
       WHERE e.merchant_id = ? AND ${inMode("p")} AND e.tag = 'payment_recovered'
         AND e.occurred_at >= ? AND e.occurred_at <= ?
       GROUP BY p.currency
       ORDER BY p.currency`,
      merchantId,
      mode,
      window.from,
      window.to
    ).all<RecoveredRow>()
  )

interface Tally {
  readonly currency: string
  readonly payments: number
  readonly volumeMinor: bigint
}

const addTo = <K>(totals: Map<string, Tally & { readonly key: K }>, key: K, row: VolumeRow): void => {
  const id = `${String(key)} ${row.currency}`
  const current = totals.get(id)
  totals.set(id, {
    key,
    currency: row.currency,
    payments: (current?.payments ?? 0) + row.payments,
    volumeMinor: (current?.volumeMinor ?? 0n) + BigInt(row.volume_minor)
  })
}

const moneyOf = (tally: Tally) => decodeMoney({ currency: tally.currency, amount: String(tally.volumeMinor) })

// The rows arrive ordered by day then currency, which the day map keeps.
const volumesOf = (rows: ReadonlyArray<VolumeRow>): Pick<AnalyticsOverview, "byDay" | "byMethod"> => {
  const days = new Map<string, Tally & { readonly key: string }>()
  const methods = new Map<string, Tally & { readonly key: PaymentMethodFilter }>()
  for (const row of rows) {
    addTo(days, row.day, row)
    const method = decodeMethod(row.method)
    if (Option.isSome(method)) {
      addTo(methods, method.value, row)
    }
  }
  return {
    byDay: Array.from(days.values(), (tally) => ({ day: tally.key, volume: moneyOf(tally), payments: tally.payments })),
    byMethod: Array.from(methods.values())
      .toSorted((left, right) =>
        left.currency === right.currency
          ? right.payments - left.payments || (left.key < right.key ? -1 : 1)
          : left.currency < right.currency ? -1 : 1
      )
      .map((tally) => ({ method: tally.key, volume: moneyOf(tally), payments: tally.payments }))
  }
}

const dominantTotals = (rows: ReadonlyArray<CostTotals>): CostTotals | undefined => {  let best: CostTotals | undefined
  for (const row of rows) {
    if (best === undefined) {
      best = row
      continue
    }
    if (row.volumeMinor > best.volumeMinor) {
      best = row
      continue
    }
    if (row.volumeMinor === best.volumeMinor && row.feeMinor > best.feeMinor) {
      best = row
    }
  }
  return best
}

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
  mode: ApiKeyMode,
  window: OverviewWindow
): Effect.fn.Return<Omit<AnalyticsOverview, "window">> {
  const currencyRows = yield* intentsByCurrency(db, merchantId, mode, window)
  const volumeRows = yield* takenVolume(db, merchantId, mode, window)
  const attemptRows = yield* attemptsByConnector(db, merchantId, mode, window)
  const costRows = yield* costsByConnector(db, merchantId, mode, window)
  const errorRows = yield* errorsByCode(db, merchantId, mode, window)
  const recoveredRows = yield* recoveredByCurrency(db, merchantId, mode, window)

  const totals = currencyRows.reduce(
    (sum, row) => ({ intents: sum.intents + row.intents, authorized: sum.authorized + row.authorized }),
    { intents: 0, authorized: 0 }
  )

  interface AttemptTally {
    attempts: number
    authorized: number
  }

  interface ConnectorTally {
    attempts: number
    authorized: number
    withToken: AttemptTally
    withoutToken: AttemptTally
  }

  const perConnector = new Map<string, ConnectorTally>()
  for (const row of attemptRows) {
    if (row.account === null) {
      continue
    }
    const entry = perConnector.get(row.account) ?? {
      attempts: 0,
      authorized: 0,
      withToken: { attempts: 0, authorized: 0 },
      withoutToken: { attempts: 0, authorized: 0 }
    }
    const authorized = row.result === "authorized" || row.result === "captured"
    const bucket = row.network_token === 1 ? entry.withToken : entry.withoutToken
    entry.attempts += row.count
    if (authorized) {
      entry.authorized += row.count
    }
    bucket.attempts += row.count
    if (authorized) {
      bucket.authorized += row.count
    }
    perConnector.set(row.account, entry)
  }

  const rateOf = (tally: AttemptTally): number =>
    tally.attempts === 0 ? 0 : tally.authorized / tally.attempts

  const costs = new Map<string, Array<CostTotals>>()
  for (const row of costRows) {
    if (row.account === null) {
      continue
    }
    const bucket = costs.get(row.account) ?? []
    bucket.push({
      connectorAccountId: row.account,
      currency: row.currency,
      approvals: row.approvals,
      volumeMinor: BigInt(row.volume_minor),
      feeMinor: BigInt(row.fee_minor),
      estimated: row.estimated,
      reported: row.reported
    })
    costs.set(row.account, bucket)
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
    ...volumesOf(volumeRows),
    recovered: recoveredRows.map((row) =>
      decodeMoney({ currency: row.currency, amount: row.recovered_minor })
    ),
    byConnector: [...perConnector.entries()]
      .map(([account, entry]) => {
        const totals = dominantTotals(costs.get(account) ?? [])
        const currency = Schema.decodeUnknownSync(CurrencyCodeSchema)(
          totals === undefined ? "NGN" : totals.currency
        )
        const approvals = totals === undefined ? 0 : totals.approvals
        const feeMinor = totals === undefined ? 0n : totals.feeMinor
        const volumeMinor = totals === undefined ? 0n : totals.volumeMinor
        const estimated = totals === undefined ? 0 : totals.estimated
        const reported = totals === undefined ? 0 : totals.reported
        return {
          connectorAccountId: decodeAccountId(account),
          payments: entry.attempts,
          authorizationRate: entry.attempts === 0 ? 0 : entry.authorized / entry.attempts,
          approvals,
          currency,
          fees: makeMoney(feeMinor, currency),
          costPerApproval: makeMoney(approvals === 0 ? 0n : feeMinor / BigInt(approvals), currency),
          effectiveRateBps: volumeMinor === 0n ? 0 : Number((feeMinor * 10_000n) / volumeMinor),
          estimatedShare: estimated + reported === 0 ? 0 : estimated / (estimated + reported),
          ...(entry.withToken.attempts > 0 && entry.withoutToken.attempts > 0
            ? {
                networkTokens: {
                  withToken: {
                    attempts: entry.withToken.attempts,
                    authorizationRate: rateOf(entry.withToken)
                  },
                  withoutToken: {
                    attempts: entry.withoutToken.attempts,
                    authorizationRate: rateOf(entry.withoutToken)
                  }
                }
              }
            : undefined)
        }
      })
      .toSorted((left, right) =>
        right.payments - left.payments ||
        (left.connectorAccountId < right.connectorAccountId ? -1 : 1)
      ),
    byErrorClass: [...perError.entries()]
      .map(([code, count]) => ({ code, count }))
      .toSorted((left, right) => right.count - left.count || (left.code < right.code ? -1 : 1))
  }
})
