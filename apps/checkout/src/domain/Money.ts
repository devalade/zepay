import { fromMinor } from "@zepay/domain"
import type { CurrencyCode, Money } from "@zepay/domain"

const symbols: Record<CurrencyCode, string> = {
  NGN: "₦",
  GHS: "GH₵",
  KES: "KSh ",
  ZAR: "R",
  XOF: "CFA ",
  XAF: "FCFA ",
  EUR: "€",
  USD: "$",
  GBP: "£",
  JPY: "¥",
  KWD: "KD "
}

const grouping = new Intl.NumberFormat("en")

export const currencySymbol = (currency: CurrencyCode): string => symbols[currency]

// `fromMinor` is the domain's exact decimal string, so the grouping below never
// passes through a float.
export const formatMoney = (money: Money): string => {
  const decimal = fromMinor(money.amount < 0n ? -money.amount : money.amount, money.currency)
  const [whole = "0", fraction] = decimal.split(".")
  const body = fraction === undefined ? grouping.format(BigInt(whole)) : `${grouping.format(BigInt(whole))}.${fraction}`
  const sign = money.amount < 0n ? "-" : ""
  return `${sign}${currencySymbol(money.currency)}${body}`
}

export const shortId = (id: string): string => {
  const separator = id.indexOf("_")
  return separator === -1 || id.length <= separator + 9 ? id : `${id.slice(0, separator + 5)}…${id.slice(-4)}`
}
