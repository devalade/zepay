import { DateTime, Option } from "effect"
import type { CurrencyCode, Timestamp } from "@zepay/domain"
import { makeRatio, parseDecimal, powerOfTen, divideRoundHalfUp } from "./decimal.ts"
import type { RateRatio } from "./decimal.ts"

export const ratesBase = "USD"

/** One currency's worth in units per 1 USD, as the provider reported it. */
export interface RateQuote {
  readonly currency: CurrencyCode
  readonly perUsd: string
}

export interface RateSnapshot {
  readonly base: typeof ratesBase
  readonly asOf: Timestamp
  readonly quotes: ReadonlyArray<RateQuote>
}

export const quoteOf = (snapshot: RateSnapshot, currency: CurrencyCode): Option.Option<string> =>
  Option.map(
    Option.fromUndefinedOr(snapshot.quotes.find((quote) => quote.currency === currency)),
    (quote) => quote.perUsd
  )

/**
 * The rate from one currency to another. Cross rates go through the base, so a
 * pair the provider does not publish still converts exactly.
 */
export const rateBetween = (
  snapshot: RateSnapshot,
  from: CurrencyCode,
  to: CurrencyCode
): Option.Option<RateRatio> => {
  if (from === to) {
    return Option.some({ numerator: 1n, denominator: 1n })
  }
  const fromRate = Option.flatMap(quoteOf(snapshot, from), parseDecimal)
  const toRate = Option.flatMap(quoteOf(snapshot, to), parseDecimal)
  if (Option.isNone(fromRate) || Option.isNone(toRate)) {
    return Option.none()
  }
  return makeRatio(
    toRate.value.units * powerOfTen(fromRate.value.scale),
    fromRate.value.units * powerOfTen(toRate.value.scale)
  )
}

/** Converts minor units between currencies at the ratio, keeping both exponents. */
export const convertMinor = (
  amount: bigint,
  fromExponent: number,
  toExponent: number,
  ratio: RateRatio
): bigint => {
  if (amount <= 0n) {
    return 0n
  }
  const shift = toExponent - fromExponent
  const numerator = amount * ratio.numerator * (shift > 0 ? powerOfTen(shift) : 1n)
  const denominator = ratio.denominator * (shift < 0 ? powerOfTen(-shift) : 1n)
  return divideRoundHalfUp(numerator, denominator)
}

export const rateIsFresh = (asOf: Timestamp, now: Timestamp, maxAgeMs: number): boolean =>
  DateTime.toEpochMillis(now) - DateTime.toEpochMillis(asOf) <= maxAgeMs
