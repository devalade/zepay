import type { Html } from "@effect/ui/html"
import {
  BF,
  BJ,
  CG,
  CI,
  CM,
  EG,
  EU,
  GA,
  GB,
  GH,
  GQ,
  GW,
  KE,
  MA,
  ML,
  NE,
  NG,
  RW,
  SN,
  TD,
  TG,
  TZ,
  UG,
  US,
  ZA,
  ZM
} from "country-flag-icons/string/3x2"

const flagSvgs = new Map<string, string>([
  ["BF", BF],
  ["BJ", BJ],
  ["CG", CG],
  ["CI", CI],
  ["CM", CM],
  ["EG", EG],
  ["EU", EU],
  ["GA", GA],
  ["GB", GB],
  ["GH", GH],
  ["GQ", GQ],
  ["GW", GW],
  ["KE", KE],
  ["MA", MA],
  ["ML", ML],
  ["NE", NE],
  ["NG", NG],
  ["RW", RW],
  ["SN", SN],
  ["TD", TD],
  ["TG", TG],
  ["TZ", TZ],
  ["UG", UG],
  ["US", US],
  ["ZA", ZA],
  ["ZM", ZM]
])

const currencyCountries = new Map<string, string>([
  ["NGN", "NG"],
  ["GHS", "GH"],
  ["KES", "KE"],
  ["ZAR", "ZA"],
  ["EGP", "EG"],
  ["MAD", "MA"],
  ["UGX", "UG"],
  ["TZS", "TZ"],
  ["RWF", "RW"],
  ["ZMW", "ZM"],
  ["USD", "US"],
  ["GBP", "GB"],
  ["EUR", "EU"]
])

// West African and Central African CFA francs are shared currencies. The
// merchant's own country names the flag only when it actually uses that franc.
const westAfricanFrancCountries = ["BJ", "BF", "CI", "GW", "ML", "NE", "SN", "TG"] as const

const centralAfricanFrancCountries = ["CM", "CF", "TD", "CG", "GQ", "GA"] as const

const memberOf = (countries: ReadonlyArray<string>, country: string | undefined): string | undefined => {
  if (country === undefined) {
    return undefined
  }
  const upper = country.toUpperCase()
  return countries.includes(upper) ? upper : undefined
}

export const countryOfCurrency = (
  currency: string,
  merchantCountry: string | undefined
): string | undefined => {
  switch (currency) {
    case "XOF":
      return memberOf(westAfricanFrancCountries, merchantCountry) ?? "CI"
    case "XAF":
      return memberOf(centralAfricanFrancCountries, merchantCountry) ?? "CM"
    default:
      return currencyCountries.get(currency)
  }
}

export interface CurrencyFlagOptions {
  readonly currency: string
  readonly country?: string
}

const dataUrl = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

export const CurrencyFlag = <M>(h: Html.H<M>, options: CurrencyFlagOptions) => {
  const country = countryOfCurrency(options.currency, options.country)
  const svg = country === undefined ? undefined : flagSvgs.get(country)
  if (svg === undefined) {
    return undefined
  }
  return h.img.class("ds-flag").attrs({
    src: dataUrl(svg),
    alt: "",
    width: "16",
    height: "12",
    loading: "lazy",
    decoding: "async"
  })
}
