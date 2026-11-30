import { Option } from "effect"
import type { CurrencyCode, MobileMoneyProvider } from "@zepay/domain"
import { countryCode } from "../primitives.ts"
import type { CountryCode } from "../protocol.ts"

export interface PawapayProviderRow {
  readonly network: MobileMoneyProvider
  readonly country: CountryCode
  readonly code: string
}

/**
 * The pawaPay provider code for one network in one country. Only codes named in
 * `docs/providers.md` are listed; a network without a row is refused rather
 * than guessed.
 */
export const pawapayProviderRows: ReadonlyArray<PawapayProviderRow> = [
  { network: "mtn", country: countryCode("BJ"), code: "MTN_MOMO_BEN" },
  { network: "moov", country: countryCode("BJ"), code: "MOOV_BEN" },
  { network: "orange", country: countryCode("CI"), code: "ORANGE_CIV" },
  { network: "wave", country: countryCode("CI"), code: "WAVE_CIV" },
  { network: "mtn", country: countryCode("GH"), code: "MTN_MOMO_GHA" },
  { network: "airtel", country: countryCode("GH"), code: "AIRTELTIGO_GHA" },
  { network: "mpesa", country: countryCode("KE"), code: "MPESA_KEN" },
  { network: "mtn", country: countryCode("CM"), code: "MTN_MOMO_CMR" },
  { network: "mtn", country: countryCode("NG"), code: "MTN_MOMO_NGA" },
  { network: "mtn", country: countryCode("RW"), code: "MTN_MOMO_RWA" },
  { network: "mtn", country: countryCode("ZM"), code: "MTN_MOMO_ZMB" },
  { network: "orange", country: countryCode("BF"), code: "ORANGE_BFA" },
  { network: "wave", country: countryCode("SN"), code: "WAVE_SEN" }
]

export const providerCodeOf = (
  network: MobileMoneyProvider,
  country: CountryCode
): Option.Option<string> =>
  Option.map(
    Option.fromNullishOr(
      pawapayProviderRows.find((row) => row.network === network && row.country === country)
    ),
    (row) => row.code
  )

/** A currency that circulates in one country names it; XOF and XAF do not. */
const currencyCountries: Readonly<Partial<Record<CurrencyCode, CountryCode>>> = {
  GHS: countryCode("GH"),
  KES: countryCode("KE"),
  NGN: countryCode("NG"),
  RWF: countryCode("RW"),
  UGX: countryCode("UG"),
  ZMW: countryCode("ZM")
}

export const countryFor = (
  requestCountry: CountryCode | undefined,
  currency: CurrencyCode
): Option.Option<CountryCode> => Option.fromNullishOr(requestCountry ?? currencyCountries[currency])
