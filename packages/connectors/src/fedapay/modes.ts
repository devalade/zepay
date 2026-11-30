import { Option } from "effect"
import type { MobileMoneyProvider } from "@zepay/domain"
import { countryCode } from "../primitives.ts"
import type { CountryCode } from "../protocol.ts"

export interface FedapayModeRow {
  readonly network: MobileMoneyProvider
  readonly country: CountryCode
  readonly mode: string
}

/** The mobile money modes that charge without sending the shopper to FedaPay's page. */
export const fedapayModeRows: ReadonlyArray<FedapayModeRow> = [
  { network: "mtn", country: countryCode("BJ"), mode: "mtn_open" },
  { network: "moov", country: countryCode("BJ"), mode: "moov" },
  { network: "celtiis", country: countryCode("BJ"), mode: "sbin" },
  { network: "moov", country: countryCode("TG"), mode: "moov_tg" },
  { network: "togocom", country: countryCode("TG"), mode: "togocel" },
  { network: "mtn", country: countryCode("CI"), mode: "mtn_ci" },
  { network: "mtn", country: countryCode("GN"), mode: "mtn_open_gn" },
  { network: "airtel", country: countryCode("NE"), mode: "airtel_ne" },
  { network: "free", country: countryCode("SN"), mode: "free_sn" }
]

export const modeOf = (network: MobileMoneyProvider, country: CountryCode): Option.Option<string> =>
  Option.map(
    Option.fromNullishOr(fedapayModeRows.find((row) => row.network === network && row.country === country)),
    (row) => row.mode
  )
