import { DateTime, Effect, Option, Schema } from "effect"
import { CurrencyCode, RatesUnavailable, Timestamp, currencyCodes } from "@zepay/domain"
import { rateIsFresh as freshAt } from "@zepay/core"
import type { RateQuote, RateSnapshot } from "@zepay/core"
import { first, run, statement } from "../db/d1.ts"

export const ratesBase = "USD"

export const ratesKey = "rates:USD"

/** A rate older than a day is no longer trusted for a shopper's price. */
export const maxRateAgeMs = 24 * 60 * 60 * 1000

/** History is kept for a month, long enough to explain a price after the fact. */
const historyRetentionMs = 30 * 24 * 60 * 60 * 1000

export const StoredRates = Schema.Struct({
  base: Schema.Literal("USD"),
  asOf: Timestamp,
  quotes: Schema.Array(
    Schema.Struct({
      currency: CurrencyCode,
      perUsd: Schema.String
    })
  )
})

export const encodeStoredRates = (snapshot: RateSnapshot): string =>
  JSON.stringify({
    base: snapshot.base,
    asOf: DateTime.formatIso(snapshot.asOf),
    quotes: snapshot.quotes
  })

const decodeStored = Schema.decodeUnknownOption(Schema.fromJsonString(StoredRates))

export const parseStoredRates = (text: string): Option.Option<RateSnapshot> =>
  Option.map(decodeStored(text), (value) => ({
    base: value.base,
    asOf: value.asOf,
    quotes: value.quotes
  }))

export const rateIsFresh = (snapshot: RateSnapshot, now: Timestamp): boolean =>
  freshAt(snapshot.asOf, now, maxRateAgeMs)

export interface ExchangeRateRow {
  readonly as_of: string
  readonly base: string
  readonly rates_json: string
  readonly fetched_at: string
}

const fromKv = (env: Env): Effect.Effect<Option.Option<RateSnapshot>> =>
  Effect.map(
    Effect.promise(() => env.CACHE.get(ratesKey)),
    (text) => (text === null ? Option.none() : parseStoredRates(text))
  )

const fromD1 = (env: Env): Effect.Effect<Option.Option<RateSnapshot>> =>
  Effect.map(
    first<ExchangeRateRow>("exchange_rates.newest", () =>
      statement(env.DB, "SELECT * FROM exchange_rates ORDER BY as_of DESC LIMIT 1").all<ExchangeRateRow>()
    ),
    (row) => (row === undefined ? Option.none() : parseStoredRates(row.rates_json))
  )

/**
 * The live rates, newest source first. KV answers the common case; D1 holds the
 * history the cron wrote, so a cleared cache still has a rate to serve. Both
 * are checked against the same 24-hour ceiling.
 */
export const readRates = (
  env: Env,
  now: Timestamp
): Effect.Effect<RateSnapshot, RatesUnavailable> =>
  Effect.gen(function* () {
    const cached = yield* fromKv(env)
    if (Option.isSome(cached) && rateIsFresh(cached.value, now)) {
      return cached.value
    }
    const stored = yield* fromD1(env)
    if (Option.isSome(stored) && rateIsFresh(stored.value, now)) {
      return stored.value
    }
    return yield* Effect.fail(new RatesUnavailable())
  })

export const writeRates = (env: Env, snapshot: RateSnapshot): Effect.Effect<void> =>
  Effect.gen(function* () {
    const encoded = encodeStoredRates(snapshot)
    const fetchedAt = DateTime.formatIso(snapshot.asOf)
    yield* Effect.promise(() => env.CACHE.put(ratesKey, encoded))
    yield* run("exchange_rates.insert", () =>
      statement(
        env.DB,
        `INSERT INTO exchange_rates (as_of, base, rates_json, fetched_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (as_of) DO UPDATE SET rates_json = excluded.rates_json, fetched_at = excluded.fetched_at`,
        DateTime.formatIso(snapshot.asOf),
        ratesBase,
        encoded,
        fetchedAt
      ).run()
    )
    const cutoff = DateTime.formatIso(
      DateTime.fromDateUnsafe(new Date(DateTime.toEpochMillis(snapshot.asOf) - historyRetentionMs))
    )
    yield* run("exchange_rates.prune", () =>
      statement(env.DB, "DELETE FROM exchange_rates WHERE as_of < ?", cutoff).run()
    )
  })

export const providerResponse = Schema.Struct({
  result: Schema.String,
  time_last_update_unix: Schema.Number,
  base_code: Schema.String,
  rates: Schema.Record(Schema.String, Schema.Number)
})

export type ProviderRates = typeof providerResponse.Type

const supported = new Set<string>(currencyCodes)

const isSupportedCurrency = (value: string): value is CurrencyCode => supported.has(value)

const decimalText = (value: number): Option.Option<string> => {
  if (!Number.isFinite(value) || value <= 0) {
    return Option.none()
  }
  const text = String(value)
  return /e/iu.test(text) ? Option.none() : Option.some(text)
}

/**
 * Keeps only the currencies Zepay prices in, and only rates that survive an
 * exact decimal parse. The provider's own update time is dropped: the snapshot
 * is stamped with the moment Zepay fetched it, which is what the 24-hour rule
 * measures.
 */
export const snapshotOfProvider = (
  provider: ProviderRates,
  fetchedAt: Timestamp
): Option.Option<RateSnapshot> => {
  if (provider.result !== "success" || provider.base_code !== ratesBase) {
    return Option.none()
  }
  const quotes: Array<RateQuote> = []
  for (const [currency, value] of Object.entries(provider.rates)) {
    if (!isSupportedCurrency(currency)) {
      continue
    }
    const perUsd = decimalText(value)
    if (Option.isSome(perUsd)) {
      quotes.push({ currency, perUsd: perUsd.value })
    }
  }
  return quotes.length === 0 ? Option.none() : Option.some({ base: "USD", asOf: fetchedAt, quotes })
}
