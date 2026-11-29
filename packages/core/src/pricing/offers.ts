import { Result } from "effect"
import { currencyCodes } from "@zepay/domain"
import type { CurrencyCode, Price } from "@zepay/domain"
import { displayAmount } from "./display.ts"
import type { AmountSource } from "./display.ts"
import type { RateSnapshot } from "./rates.ts"

export interface CurrencyOffer {
  readonly currency: CurrencyCode
  readonly source: AmountSource
}

/**
 * The currencies a payment page may offer. A currency the seller set comes
 * first, in the order the currencies were set; conversion candidates follow
 * only when at least one price can display them at the live rate.
 */
export const currencyOffers = (
  prices: ReadonlyArray<Price>,
  rates: RateSnapshot | undefined
): ReadonlyArray<CurrencyOffer> => {
  const set: Array<CurrencyCode> = []
  for (const price of prices) {
    for (const entry of price.currencyPrices) {
      if (!set.includes(entry.amount.currency)) {
        set.push(entry.amount.currency)
      }
    }
  }
  const converted = currencyCodes.filter(
    (currency) =>
      !set.includes(currency) &&
      prices.some((price) => Result.isSuccess(displayAmount(price, currency, rates)))
  )
  return [
    ...set.map((currency) => ({ currency, source: "set" as const })),
    ...converted.map((currency) => ({ currency, source: "converted" as const }))
  ]
}
