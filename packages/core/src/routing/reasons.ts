import type { ConnectorError, MobileMoneyProvider } from "@zepay/domain"
import type { BetaStats } from "./bandit.ts"
import { banditSettings } from "./config.ts"
import { methodKindOf } from "./model.ts"
import type { CountryCode, RoutingMethod, RoutingMode, RoutingPayment } from "./model.ts"

// What a merchant reads under "why this provider". No account ids, no
// statistics terms.

const methodWords = {
  card: "card payments",
  mobile_money: "mobile money payments",
  bank_transfer: "bank transfers",
  wallet_redirect: "wallet payments"
} satisfies Readonly<Record<RoutingMethod, string>>

const regionNames = new Intl.DisplayNames(["en"], { type: "region" })

const networkWords = {
  mtn: "MTN",
  orange: "Orange Money",
  mpesa: "M-Pesa",
  moov: "Moov Money",
  wave: "Wave",
  celtiis: "Celtiis",
  togocom: "Togocom",
  free: "Free Money",
  airtel: "Airtel Money"
} satisfies Readonly<Record<MobileMoneyProvider, string>>

const countryName = (country: CountryCode): string => regionNames.of(country) ?? country

/** "MTN payments from Benin", or "mobile money payments from Benin" when the network is not known apart. */
export const describeSource = ({ method, country }: RoutingPayment, byNetwork: boolean): string => {
  const what =
    byNetwork && method._tag === "mobile_money" ? `${networkWords[method.provider]} payments` : methodWords[methodKindOf(method)]
  return `${what} from ${countryName(country)}`
}

const nounOf = (mode: RoutingMode): string => (mode === "payout" ? "payout" : "payment")

export const describeKind = (payment: RoutingPayment, mode: RoutingMode): string => {
  const what = mode === "payout" ? "payouts" : methodWords[methodKindOf(payment.method)]
  const later = mode === "payment" && payment.captureMode === "manual" ? " that you capture later" : ""
  const direction = mode === "payout" ? "to" : "from"
  return `${what}${later} in ${payment.amount.currency} ${direction} ${countryName(payment.country)}`
}

/** The share of recent tries that worked, or undefined before the first one. */
export const recentShare = (stats: BetaStats): number | undefined => {
  const succeeded = stats.alpha - banditSettings.prior.alpha
  const tried = succeeded + stats.beta - banditSettings.prior.beta
  return tried > 1e-9 ? succeeded / tried : undefined
}

export const recordReason = (stats: BetaStats, mode: RoutingMode): string => {
  const share = recentShare(stats)
  if (share === undefined) {
    return `No ${nounOf(mode)}s like this yet, so it gets a small share to learn from`
  }
  const worked = mode === "payout" ? "went through" : "approved"
  return `${Math.round(share * 100)}% of recent ${nounOf(mode)}s ${worked}`
}

export type EarlierTry = "no_answer" | "refused" | "failed"

export const earlierTryOf = (error: ConnectorError): EarlierTry => {
  switch (error._tag) {
    case "ConnectorTimeout":
    case "ConnectorUnavailable":
      return "no_answer"
    case "ConnectorDeclined":
      return "refused"
    case "ConnectorRateLimited":
    case "ConnectorAuthFailed":
    case "ConnectorInvalidRequest":
    case "ConnectorUnexpectedResponse":
      return "failed"
  }
}

/** Why a second or later provider got the payment. */
export const retryReason = (earlier: EarlierTry, tried: number, mode: RoutingMode = "payment"): string => {
  const who = tried > 1 ? "the provider before it" : "the first provider"
  switch (earlier) {
    case "no_answer":
      return `Tried after ${who} did not answer.`
    case "refused":
      return mode === "payout"
        ? `Tried after ${who} refused the payout.`
        : `Tried after ${who} declined the payment.`
    case "failed":
      return `Tried after ${who} could not take the ${nounOf(mode)}.`
  }
}
