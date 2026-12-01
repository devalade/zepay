import type { Html } from "@effect/ui/html"
import {
  AT,
  BE,
  BF,
  CF,
  BJ,
  CG,
  CI,
  CM,
  CY,
  DE,
  EE,
  ES,
  FI,
  FR,
  GA,
  GB,
  GH,
  GQ,
  GR,
  GW,
  HR,
  IE,
  IT,
  JP,
  KE,
  KW,
  LT,
  LU,
  LV,
  ML,
  MT,
  NE,
  NG,
  NL,
  PT,
  RW,
  SI,
  SK,
  SN,
  TD,
  TG,
  UG,
  US,
  ZA,
  ZM
} from "country-flag-icons/string/3x2"

const flagSvgs = new Map<string, string>([
  ["AT", AT],
  ["BE", BE],
  ["BF", BF],
  ["CF", CF],
  ["BJ", BJ],
  ["CG", CG],
  ["CI", CI],
  ["CM", CM],
  ["CY", CY],
  ["DE", DE],
  ["EE", EE],
  ["ES", ES],
  ["FI", FI],
  ["FR", FR],
  ["GA", GA],
  ["GB", GB],
  ["GH", GH],
  ["GQ", GQ],
  ["GR", GR],
  ["GW", GW],
  ["HR", HR],
  ["IE", IE],
  ["IT", IT],
  ["JP", JP],
  ["KE", KE],
  ["KW", KW],
  ["LT", LT],
  ["LU", LU],
  ["LV", LV],
  ["ML", ML],
  ["MT", MT],
  ["NE", NE],
  ["NG", NG],
  ["NL", NL],
  ["PT", PT],
  ["RW", RW],
  ["SI", SI],
  ["SK", SK],
  ["SN", SN],
  ["TD", TD],
  ["TG", TG],
  ["UG", UG],
  ["US", US],
  ["ZA", ZA],
  ["ZM", ZM]
])

/**
 * One table for every currency a shopper or merchant can pick: the country
 * whose flag stands for it. A currency without one entry is a shared one.
 */
const currencyCountries: ReadonlyMap<string, string> = new Map([
  ["NGN", "NG"],
  ["GHS", "GH"],
  ["KES", "KE"],
  ["ZAR", "ZA"],
  ["RWF", "RW"],
  ["UGX", "UG"],
  ["ZMW", "ZM"],
  ["USD", "US"],
  ["GBP", "GB"],
  ["JPY", "JP"],
  ["KWD", "KW"]
])

// A shared currency has no single flag: XOF, XAF and EUR are used by several
// countries, so they take a lettered tile instead of claiming one of them.
const sharedCurrencies: ReadonlySet<string> = new Set(["XOF", "XAF", "EUR"])

export const countryOfCurrency = (currency: string): string | undefined =>
  sharedCurrencies.has(currency) ? undefined : currencyCountries.get(currency)

export interface FlagOptions {
  /** A two-letter country code, drawn as its flag. */
  readonly country: string
}

export interface CurrencyFlagOptions {
  /** A currency code, drawn as its country's flag or a lettered tile. */
  readonly currency: string
}

const dataUrl = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

const flagOf = <M>(h: Html.H<M>, country: string) => {
  const svg = flagSvgs.get(country.toUpperCase())
  return svg === undefined
    ? undefined
    : h.img.class("ds-flag").attrs({
      src: dataUrl(svg),
      alt: "",
      width: "16",
      height: "12",
      loading: "lazy",
      decoding: "async"
    })
}

/** The flag of a country, at the 16px mark size every list and select uses. */
export const CountryFlag = <M>(h: Html.H<M>, options: FlagOptions) => flagOf(h, options.country)

/**
 * The mark for a currency: its own country's flag, or a lettered tile when the
 * currency is shared by several countries.
 */
export const CurrencyFlag = <M>(h: Html.H<M>, options: CurrencyFlagOptions) => {
  const country = countryOfCurrency(options.currency)
  const flag = country === undefined ? undefined : flagOf(h, country)
  return (
    flag ??
    h.span.class("ds-flag", "ds-flag-letter").attr("aria-hidden", "true").children(options.currency)
  )
}

/** A select item for a currency, with the currency's mark before its code. */
export const CurrencyItem = (currency: string) => ({
  value: currency,
  label: currency,
  currency
})

export const currencyItemsOf = (currencies: ReadonlyArray<string>) =>
  currencies.map((currency) => CurrencyItem(currency))

/** A select item for a country, with the country's flag before its name. */
export const CountryItem = (country: string, label: string) => ({
  value: country,
  label,
  country
})
