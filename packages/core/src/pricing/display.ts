import { Result, Option } from "effect"
import { CurrencyNotOffered, RatesUnavailable, exponentOf } from "@zepay/domain"
import type { CurrencyCode, Money, Price, Timestamp } from "@zepay/domain"
import { convertMinor, rateBetween } from "./rates.ts"
import type { RateSnapshot } from "./rates.ts"
import { ratioText } from "./decimal.ts"
import { cleanAmount } from "./rounding.ts"

export type AmountSource = "set" | "converted"

export interface DisplayedAmount {
  readonly amount: Money
  /** `set` means the seller's own currency price, used untouched. */
  readonly source: AmountSource
  /** Present only for a converted amount: the cross rate and the snapshot time. */
  readonly rate?: string
  readonly rateAsOf?: Timestamp
}

export type DisplayError = CurrencyNotOffered | RatesUnavailable

/**
 * Rule 16: a currency price the seller set always wins, exactly. Only a
 * currency without one is converted from the main currency at the live rate
 * and rounded to a clean amount; a price with conversion turned off offers
 * nothing else.
 */
export const displayAmount = (
  price: Price,
  displayCurrency: CurrencyCode,
  rates: RateSnapshot | undefined
): Result.Result<DisplayedAmount, DisplayError> => {
  const set = price.currencyPrices.find((entry) => entry.amount.currency === displayCurrency)
  if (set !== undefined) {
    return Result.succeed({ amount: set.amount, source: "set" })
  }
  if (!price.convertOtherCurrencies) {
    return Result.fail(new CurrencyNotOffered({ currency: displayCurrency }))
  }
  const main = price.currencyPrices.find((entry) => entry.amount.currency === price.mainCurrency)
  if (main === undefined) {
    return Result.fail(new CurrencyNotOffered({ currency: displayCurrency }))
  }
  if (rates === undefined) {
    return Result.fail(new RatesUnavailable())
  }
  const ratio = rateBetween(rates, price.mainCurrency, displayCurrency)
  if (Option.isNone(ratio)) {
    return Result.fail(new RatesUnavailable())
  }
  return Result.succeed({
    amount: {
      currency: displayCurrency,
      amount: cleanAmount(
        convertMinor(
          main.amount.amount,
          exponentOf(price.mainCurrency),
          exponentOf(displayCurrency),
          ratio.value
        ),
        displayCurrency
      )
    },
    source: "converted",
    rate: ratioText(ratio.value),
    rateAsOf: rates.asOf
  })
}
