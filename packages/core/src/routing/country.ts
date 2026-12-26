import type { CurrencyCode, PaymentMethod } from "@zepay/domain"
import { Option, Schema } from "effect"
import { countryCurrencies } from "../pricing/market.ts"
import { CountryCode } from "./model.ts"
import type { CountryCode as CountryCodeType } from "./model.ts"

const country = Schema.decodeUnknownSync(CountryCode)
const decodeCountry = Schema.decodeUnknownOption(CountryCode)

interface Numbering {
  readonly country: CountryCodeType
  readonly code: string
  /** Digits after the calling code. */
  readonly lengths: ReadonlyArray<number>
}

/**
 * The countries whose wallets a provider can charge, and a few that shoppers
 * travel from. +1 is left out: it covers the United States, Canada and much of
 * the Caribbean, so it names no single country.
 */
const numbering: ReadonlyArray<Numbering> = [
  { country: country("BF"), code: "226", lengths: [8] },
  { country: country("BJ"), code: "229", lengths: [8, 10] },
  { country: country("CG"), code: "242", lengths: [9] },
  { country: country("CI"), code: "225", lengths: [10] },
  { country: country("CM"), code: "237", lengths: [9] },
  { country: country("FR"), code: "33", lengths: [9] },
  { country: country("GB"), code: "44", lengths: [10] },
  { country: country("GH"), code: "233", lengths: [9] },
  { country: country("GN"), code: "224", lengths: [9] },
  { country: country("KE"), code: "254", lengths: [9] },
  { country: country("ML"), code: "223", lengths: [8] },
  { country: country("NE"), code: "227", lengths: [8] },
  { country: country("NG"), code: "234", lengths: [10] },
  { country: country("RW"), code: "250", lengths: [9] },
  { country: country("SN"), code: "221", lengths: [9] },
  { country: country("TG"), code: "228", lengths: [8] },
  { country: country("UG"), code: "256", lengths: [9] },
  { country: country("ZA"), code: "27", lengths: [9] },
  { country: country("ZM"), code: "260", lengths: [9] }
]

/**
 * The country a phone number belongs to, or undefined when it does not say. A
 * number written without + or 00 may be a local one, so it counts only when the
 * whole number has the length of that country.
 */
export const countryOfPhone = (phoneNumber: string): CountryCodeType | undefined => {
  const digits = phoneNumber.replaceAll(/\D/gu, "")
  const abroad = phoneNumber.trim().startsWith("+") || digits.startsWith("00")
  const whole = digits.startsWith("00") ? digits.slice(2) : digits
  return numbering.find(
    ({ code, lengths }) =>
      whole.startsWith(code) && (abroad || lengths.includes(whole.length - code.length))
  )?.country
}

// Cloudflare answers XX when it does not know the country and T1 for Tor.
const unknownCountry = "XX"

/** A real country code, or undefined for anything else someone may have sent. */
export const knownCountry = (value: string | null | undefined): CountryCodeType | undefined => {
  const code = value?.trim().toUpperCase()
  return code === unknownCountry ? undefined : Option.getOrUndefined(decodeCountry(code))
}

export interface PaymentCountries {
  /** What a provider account must cover to take the payment. */
  readonly eligibility: CountryCodeType
  /** Where the payment comes from. Routing learns by it. */
  readonly origin: CountryCodeType
}

/**
 * A wallet can only be charged by a provider that works in the wallet's own
 * country. Every other provider lists the countries its sellers can be in, and
 * takes cards from anywhere.
 */
export const paymentCountries = (
  method: PaymentMethod,
  shopper: string | undefined,
  seller: CountryCodeType
): PaymentCountries => {
  const from = knownCountry(shopper) ?? seller
  if (method._tag !== "mobile_money") {
    return { eligibility: seller, origin: from }
  }
  const wallet = countryOfPhone(method.phoneNumber) ?? from
  return { eligibility: wallet, origin: wallet }
}

/**
 * The countries a shopper's wallet may be in before they have typed its number:
 * their own when it uses the currency, otherwise every one that does.
 */
export const walletCountries = (
  currency: CurrencyCode,
  visitor: string | undefined,
  seller: CountryCodeType
): ReadonlyArray<CountryCodeType> => {
  const here = knownCountry(visitor)
  if (here !== undefined && countryCurrencies.get(here) === currency) {
    return [here]
  }
  const users = [...countryCurrencies].flatMap(([code, used]) => (used === currency ? [country(code)] : []))
  return [...new Set([...(here === undefined ? [] : [here]), seller, ...users])]
}
