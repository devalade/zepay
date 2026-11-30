import { Clock, Effect, Option, Schema } from "effect"
import type { HttpClient } from "effect/http"
import { ConnectorUnexpectedResponse, Timestamp } from "@zepay/domain"
import type { ConnectorError } from "@zepay/domain"
import type { ListTransactionsRequest, ProviderTransaction } from "../protocol.ts"
import type { ProviderTransactionKind, ProviderTransactionStatus } from "../protocol.ts"
import { callFeexpay } from "./client.ts"
import type { FeexpayConfig } from "./config.ts"
import { FeexpayHistory } from "./wire.ts"
import type { FeexpayHistoryRow } from "./wire.ts"

const DAY_MS = 24 * 60 * 60 * 1000

/** What FeexPay accepts in one request, and what it says it returns at most. */
const maxRangeDays = 31
const maxRows = 500

const dayMillis = (day: string): number => Date.parse(`${day}T00:00:00.000Z`)

const dayOf = (millis: number): string => new Date(millis).toISOString().slice(0, 10)

const nextDay = (day: string): string => dayOf(dayMillis(day) + DAY_MS)

const daysIn = (from: string, to: string): number =>
  Math.round((dayMillis(to) - dayMillis(from)) / DAY_MS) + 1

/**
 * FeexPay refuses a range longer than 31 days, so a longer request is cut into
 * consecutive windows that cover both ends once.
 */
const windows = (from: string, to: string): ReadonlyArray<{ readonly from: string; readonly to: string }> => {
  const result: Array<{ from: string; to: string }> = []
  let start = from
  while (dayMillis(start) <= dayMillis(to)) {
    const end = dayOf(dayMillis(start) + (maxRangeDays - 1) * DAY_MS)
    const windowEnd = dayMillis(end) > dayMillis(to) ? to : end
    result.push({ from: start, to: windowEnd })
    start = nextDay(windowEnd)
  }
  return result
}

const kindOf = (raw: string): Option.Option<ProviderTransactionKind> => {
  switch (raw.toUpperCase()) {
    case "PAYIN":
      return Option.some("payin")
    case "PAYOUT":
      return Option.some("payout")
    case "REFUND":
      return Option.some("refund")
    default:
      return Option.none()
  }
}

const statusOf = (raw: string): Option.Option<ProviderTransactionStatus> => {
  switch (raw.toUpperCase()) {
    case "SUCCESSFUL":
      return Option.some("succeeded")
    case "PENDING":
    case "IN PENDING STATE":
      return Option.some("pending")
    case "FAILED":
      return Option.some("failed")
    case "CANCELED":
    case "CANCELLED":
      return Option.some("canceled")
    default:
      return Option.none()
  }
}

/** History amounts are whole units, which is the minor unit for XOF and XAF. */
const amountOf = (value: string | number | null | undefined): Option.Option<bigint> => {
  if (value === null || value === undefined) {
    return Option.none()
  }
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isInteger(parsed)) {
    return Option.none()
  }
  return Option.some(BigInt(parsed))
}

const occurredAtOf = (row: FeexpayHistoryRow, fallbackDay: string): Timestamp => {
  const parsed = row.date === null || row.date === undefined ? Number.NaN : Date.parse(row.date)
  const millis = Number.isNaN(parsed) ? dayMillis(fallbackDay) : parsed
  return Schema.decodeSync(Timestamp)(new Date(millis).toISOString())
}

const transactionOf = (
  row: FeexpayHistoryRow,
  fallbackDay: string
): Option.Option<ProviderTransaction> =>
  Option.flatMap(Option.all([kindOf(row.type), statusOf(row.status), amountOf(row.amount)]), ([kind, status, amountMinor]) =>
    Option.some({
      reference: row.reference,
      kind,
      status,
      amountMinor,
      occurredAt: occurredAtOf(row, fallbackDay)
    })
  )

/**
 * Reads one window, and halves it whenever the row cap or the reported total
 * says the answer was cut short. A single day that still overflows keeps the
 * first 500 rows: the provider gives no narrower key to page by.
 */
const expand = (
  config: FeexpayConfig,
  from: string,
  to: string
): Effect.Effect<ReadonlyArray<FeexpayHistoryRow>, ConnectorError, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const reply = yield* callFeexpay(
      config,
      {
        method: "POST",
        path: "/api/transactions/history",
        body: { start_date: from, end_date: to, shop: config.shopId, type: "ALL" }
      },
      FeexpayHistory
    )
    const rows = reply.body.data
    const total = reply.body.total ?? rows.length
    if (total <= rows.length && rows.length <= maxRows) {
      return rows
    }
    if (from === to) {
      return rows.slice(0, maxRows)
    }
    const start = dayMillis(from)
    const span = Math.max(0, Math.floor((dayMillis(to) - start) / DAY_MS / 2))
    const middle = dayOf(start + span * DAY_MS)
    const first = yield* expand(config, from, middle)
    const second = yield* expand(config, nextDay(middle), to)
    return [...first, ...second]
  })

export const listFeexpayTransactions = (
  config: FeexpayConfig,
  request: ListTransactionsRequest
): Effect.Effect<ReadonlyArray<ProviderTransaction>, ConnectorError, HttpClient.HttpClient> => {
  if (dayMillis(request.from) > dayMillis(request.to)) {
    return Effect.fail(
      new ConnectorUnexpectedResponse({ status: 400, bodySnippet: "the history range ends before it starts" })
    )
  }
  return Effect.gen(function* () {
    const rows: Array<FeexpayHistoryRow> = []
    for (const window of windows(request.from, request.to)) {
      const read = yield* expand(config, window.from, window.to)
      rows.push(...read)
    }
    const now = yield* Clock.currentTimeMillis
    const fallback = dayOf(now)
    return rows.flatMap((row) => Option.toArray(transactionOf(row, fallback)))
  })
}

export { daysIn, nextDay, windows }
