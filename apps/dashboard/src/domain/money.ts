import { fromMinor } from "@zepay/domain"
import type { CurrencyCode } from "@zepay/domain"
import type { Money } from "@zepay/domain"
import { DateTime } from "effect"

export const formatAmount = (amount: bigint, currency: CurrencyCode): string => {
  const text = fromMinor(amount, currency)
  const negative = text.startsWith("-")
  const magnitude = negative ? text.slice(1) : text
  const [whole, fraction] = magnitude.split(".")
  const grouped = (whole ?? "").replaceAll(/\B(?=(\d{3})+(?!\d))/gu, ",")
  const decimals = fraction === undefined ? "" : `.${fraction}`
  return `${negative ? "-" : ""}${grouped}${decimals}`
}

export const formatMoney = (money: Money): string => `${money.currency} ${formatAmount(money.amount, money.currency)}`

// A cost is only meaningful in the currency it was measured in. Never show a
// figure from another currency under a route's own currency.
export const formatCostPerApproval = (
  cost: Money | undefined,
  currency: CurrencyCode
): string =>
  cost === undefined || cost.currency !== currency
    ? "No cost data"
    : `${formatAmount(cost.amount, currency)} ${currency} / approval`

export const formatRate = (rate: number): string => `${(rate * 100).toFixed(1)}%`

export const formatCount = (value: number): string => value.toLocaleString("en-US")

export const formatShare = (share: number): string => `${(share * 100).toFixed(1)}%`

export const formatScore = (score: number): string => score.toFixed(3)

export const shortId = (id: string): string => {
  const parts = id.split("_")
  const body = parts[1] ?? id
  return body.length > 8 ? `${body.slice(0, 4)}…${body.slice(-4)}` : body
}

export const shortRef = (id: string): string => {
  const underscore = id.indexOf("_")
  return underscore === -1 ? shortId(id) : `${id.slice(0, underscore + 1)}…${id.slice(-4)}`
}

export const formatMoment = (moment: DateTime.Utc): string => DateTime.formatIso(moment).slice(0, 16).replace("T", " ") + " UTC"

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export const formatDay = (moment: DateTime.Utc): string => {
  const iso = DateTime.formatIso(moment)
  const [date, time] = iso.split("T")
  const [, month, day] = (date ?? "").split("-")
  return `${day ?? ""} ${months[Number(month) - 1] ?? ""} ${(time ?? "").slice(0, 5)}`
}
