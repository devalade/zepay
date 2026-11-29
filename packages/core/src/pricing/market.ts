import { Option } from "effect"
import { currencyCodes } from "@zepay/domain"
import type { CurrencyCode } from "@zepay/domain"

/**
 * Where a shopper's display currency starts: the country the edge reports for
 * the request. A country outside this table still gets a currency (USD), so a
 * payment page always has an amount to show.
 */
export const countryCurrencies: ReadonlyMap<string, CurrencyCode> = new Map([
  ["NG", "NGN"],
  ["GH", "GHS"],
  ["KE", "KES"],
  ["ZA", "ZAR"],
  ["BJ", "XOF"],
  ["BF", "XOF"],
  ["CI", "XOF"],
  ["GW", "XOF"],
  ["ML", "XOF"],
  ["NE", "XOF"],
  ["SN", "XOF"],
  ["TG", "XOF"],
  ["CM", "XAF"],
  ["CF", "XAF"],
  ["TD", "XAF"],
  ["CG", "XAF"],
  ["GA", "XAF"],
  ["GQ", "XAF"],
  ["US", "USD"],
  ["GB", "GBP"],
  ["JP", "JPY"],
  ["KW", "KWD"],
  ["AT", "EUR"],
  ["BE", "EUR"],
  ["CY", "EUR"],
  ["DE", "EUR"],
  ["EE", "EUR"],
  ["ES", "EUR"],
  ["FI", "EUR"],
  ["FR", "EUR"],
  ["GR", "EUR"],
  ["HR", "EUR"],
  ["IE", "EUR"],
  ["IT", "EUR"],
  ["LT", "EUR"],
  ["LU", "EUR"],
  ["LV", "EUR"],
  ["MT", "EUR"],
  ["NL", "EUR"],
  ["PT", "EUR"],
  ["SI", "EUR"],
  ["SK", "EUR"]
])

export const defaultDisplayCurrency: CurrencyCode = "USD"

const isCurrencyCode = (value: string): value is CurrencyCode =>
  currencyCodes.some((code) => code === value)

export const normalizeCurrency = (text: string): Option.Option<CurrencyCode> => {
  const upper = text.toUpperCase()
  return isCurrencyCode(upper) ? Option.some(upper) : Option.none()
}

/** The shopper's pick wins; otherwise their country decides; otherwise USD. */
export const displayCurrencyFor = (
  country: string | undefined,
  requested: Option.Option<CurrencyCode>
): CurrencyCode => {
  if (Option.isSome(requested)) {
    return requested.value
  }
  if (country === undefined) {
    return defaultDisplayCurrency
  }
  return countryCurrencies.get(country.toUpperCase()) ?? defaultDisplayCurrency
}
