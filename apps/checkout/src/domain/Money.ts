import { fromMinor } from "@zepay/domain"
import type { CurrencyCode, Money } from "@zepay/domain"

const symbols: Record<CurrencyCode, string> = {
  NGN: "₦",
  GHS: "GH₵",
  KES: "KSh ",
  ZAR: "R",
  XOF: "CFA ",
  XAF: "FCFA ",
  RWF: "FRw ",
  UGX: "USh ",
  ZMW: "K",
  EUR: "€",
  USD: "$",
  GBP: "£",
  JPY: "¥",
  KWD: "KD "
}

const grouping = new Intl.NumberFormat("en")

export const currencySymbol = (currency: CurrencyCode): string => symbols[currency]

export interface MoneyParts {
  /** The sign and the symbol, which the checkout styles and spaces as one run. */
  readonly prefix: string
  /** The grouped amount, with the currency's exponent deciding its decimals. */
  readonly amount: string
}

// `fromMinor` is the domain's exact decimal string, so the grouping below never
// passes through a float.
export const moneyParts = (money: Money): MoneyParts => {
  const decimal = fromMinor(money.amount < 0n ? -money.amount : money.amount, money.currency)
  const [whole = "0", fraction] = decimal.split(".")
  const amount =
    fraction === undefined ? grouping.format(BigInt(whole)) : `${grouping.format(BigInt(whole))}.${fraction}`
  return { prefix: `${money.amount < 0n ? "-" : ""}${currencySymbol(money.currency)}`, amount }
}

export const shortId = (id: string): string => {
  const separator = id.indexOf("_")
  return separator === -1 || id.length <= separator + 9 ? id : `${id.slice(0, separator + 5)}…${id.slice(-4)}`
}

/** The amount as a shopper reads it, symbol and grouped decimals. */
export const moneyText = (money: Money): string => {
  const { prefix, amount } = moneyParts(money)
  return `${prefix}${amount}`
}

export const intervalText = (interval: "month" | "year"): string => interval
