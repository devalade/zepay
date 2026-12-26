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

const dataUrl = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

/** The flag of a country as an image address, from the open-licensed country-flag-icons set. */
export const flagOf = (country: string): string | undefined => {
  const svg = flagSvgs.get(country.toUpperCase())
  return svg === undefined ? undefined : dataUrl(svg)
}
