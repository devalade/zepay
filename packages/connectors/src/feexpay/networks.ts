import { Option } from "effect"
import type { MobileMoneyProvider } from "@zepay/domain"
import { countryCode } from "../primitives.ts"
import type { CountryCode } from "../protocol.ts"

export interface FeexpayNetworkRow {
  readonly network: MobileMoneyProvider
  readonly country: CountryCode
  readonly code: string
}

/**
 * The FeexPay network code for one network in one country. Only codes named in
 * `docs/providers.md` are listed; a network without a row is refused rather
 * than guessed.
 */
export const feexpayNetworkRows: ReadonlyArray<FeexpayNetworkRow> = [
  { network: "mtn", country: countryCode("BJ"), code: "mtn" },
  { network: "moov", country: countryCode("BJ"), code: "moov" },
  { network: "celtiis", country: countryCode("BJ"), code: "celtiis_bj" },
  { network: "mtn", country: countryCode("CI"), code: "mtn_ci" },
  { network: "moov", country: countryCode("CI"), code: "moov_ci" },
  { network: "wave", country: countryCode("CI"), code: "wave_ci" },
  { network: "orange", country: countryCode("CI"), code: "orange_ci" },
  { network: "mtn", country: countryCode("CG"), code: "mtn_cg" },
  { network: "wave", country: countryCode("SN"), code: "wave_sn" },
  { network: "orange", country: countryCode("SN"), code: "orange_sn" },
  { network: "free", country: countryCode("SN"), code: "free_sn" },
  { network: "togocom", country: countryCode("TG"), code: "togocom_tg" },
  { network: "moov", country: countryCode("TG"), code: "moov_tg" }
]

export const networkCodeOf = (
  network: MobileMoneyProvider,
  country: CountryCode
): Option.Option<string> =>
  Option.map(
    Option.fromNullishOr(
      feexpayNetworkRows.find((row) => row.network === network && row.country === country)
    ),
    (row) => row.code
  )

/** Wave and Orange answer with a `payment_url` the shopper has to open. */
export const redirectNetworkCodes: ReadonlyArray<string> = ["wave_ci", "orange_ci", "wave_sn", "orange_sn"]

export const redirectsWithUrl = (code: string): boolean => redirectNetworkCodes.includes(code)

export interface FeexpayPayoutRow {
  readonly network: MobileMoneyProvider
  readonly country: CountryCode
  /** Path after the base URL, for `POST /api/payouts/public/...`. */
  readonly path: string
  /** Benin's shared transfer endpoint names the network in the body. */
  readonly networkName?: "MTN" | "MOOV"
}

/**
 * The payout endpoint for one network in one country. Benin MTN and Moov share
 * `/transfer/global` and name the network in the body; every other corridor has
 * its own path. Only the corridors named in `docs/providers.md` are listed.
 */
export const feexpayPayoutRows: ReadonlyArray<FeexpayPayoutRow> = [
  { network: "mtn", country: countryCode("BJ"), path: "/api/payouts/public/transfer/global", networkName: "MTN" },
  { network: "moov", country: countryCode("BJ"), path: "/api/payouts/public/transfer/global", networkName: "MOOV" },
  { network: "celtiis", country: countryCode("BJ"), path: "/api/payouts/public/celtiis_bj" },
  { network: "mtn", country: countryCode("CI"), path: "/api/payouts/public/mtn_ci" },
  { network: "moov", country: countryCode("CI"), path: "/api/payouts/public/moov_ci" },
  { network: "wave", country: countryCode("CI"), path: "/api/payouts/public/wave_ci" },
  { network: "mtn", country: countryCode("CG"), path: "/api/payouts/public/mtn_cg" },
  { network: "wave", country: countryCode("SN"), path: "/api/payouts/public/wave_sn" },
  { network: "orange", country: countryCode("SN"), path: "/api/payouts/public/orange_sn" },
  { network: "free", country: countryCode("SN"), path: "/api/payouts/public/free_sn" }
]

export const payoutRowOf = (
  network: MobileMoneyProvider,
  country: CountryCode
): Option.Option<FeexpayPayoutRow> =>
  Option.fromNullishOr(
    feexpayPayoutRows.find((row) => row.network === network && row.country === country)
  )
