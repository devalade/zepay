import { Option, Schema } from "effect"

export const currencyCodes = [
  "NGN",
  "GHS",
  "KES",
  "ZAR",
  "XOF",
  "XAF",
  "RWF",
  "UGX",
  "ZMW",
  "EUR",
  "USD",
  "GBP",
  "JPY",
  "KWD"
] as const

export const CurrencyCode = Schema.Literals(currencyCodes)

export type CurrencyCode = typeof CurrencyCode.Type

export interface Currency {
  readonly code: CurrencyCode
  readonly exponent: number
}

export const currencies = {
  NGN: { code: "NGN", exponent: 2 },
  GHS: { code: "GHS", exponent: 2 },
  KES: { code: "KES", exponent: 2 },
  ZAR: { code: "ZAR", exponent: 2 },
  XOF: { code: "XOF", exponent: 0 },
  XAF: { code: "XAF", exponent: 0 },
  RWF: { code: "RWF", exponent: 0 },
  UGX: { code: "UGX", exponent: 0 },
  ZMW: { code: "ZMW", exponent: 2 },
  EUR: { code: "EUR", exponent: 2 },
  USD: { code: "USD", exponent: 2 },
  GBP: { code: "GBP", exponent: 2 },
  JPY: { code: "JPY", exponent: 0 },
  KWD: { code: "KWD", exponent: 3 }
} satisfies Record<CurrencyCode, Currency>

export const currencyOf = (code: CurrencyCode): Currency => currencies[code]

export const exponentOf = (code: CurrencyCode): number => currencyOf(code).exponent

export const Money = Schema.Struct({
  currency: CurrencyCode,
  amount: Schema.BigIntFromString
})

export type Money = typeof Money.Type

export type MoneyEncoded = typeof Money.Encoded

export type Ordering = -1 | 0 | 1

export const makeMoney = (amount: bigint, currency: CurrencyCode): Money => ({ amount, currency })

export const zero = (currency: CurrencyCode): Money => makeMoney(0n, currency)

export const isZero = (money: Money): boolean => money.amount === 0n

export const add = (left: Money, right: Money): Option.Option<Money> =>
  left.currency === right.currency
    ? Option.some(makeMoney(left.amount + right.amount, left.currency))
    : Option.none()

export const subtract = (left: Money, right: Money): Option.Option<Money> => {
  if (left.currency !== right.currency) {
    return Option.none()
  }
  const amount = left.amount - right.amount
  return amount < 0n ? Option.none() : Option.some(makeMoney(amount, left.currency))
}

export const compare = (left: Money, right: Money): Option.Option<Ordering> => {
  if (left.currency !== right.currency) {
    return Option.none()
  }
  if (left.amount < right.amount) {
    return Option.some(-1)
  }
  return left.amount > right.amount ? Option.some(1) : Option.some(0)
}

export const sum = (amounts: ReadonlyArray<Money>): Option.Option<Money> => {
  const first = amounts[0]
  if (first === undefined) {
    return Option.none()
  }
  let total = first
  for (const amount of amounts.slice(1)) {
    const next = add(total, amount)
    if (Option.isNone(next)) {
      return Option.none()
    }
    total = next.value
  }
  return Option.some(total)
}

const DECIMAL_AMOUNT = /^(-?)(\d+)(?:\.(\d+))?$/

export const toMinor = (major: string, currency: CurrencyCode): Option.Option<bigint> => {
  const match = DECIMAL_AMOUNT.exec(major)
  if (match === null) {
    return Option.none()
  }
  const whole = match[2]
  const fraction = match[3]
  if (whole === undefined) {
    return Option.none()
  }
  const digits = fraction ?? ""
  const exponent = exponentOf(currency)
  if (digits.length > exponent) {
    return Option.none()
  }
  const sign = match[1] === "-" ? -1n : 1n
  return Option.some(sign * BigInt(whole + digits.padEnd(exponent, "0")))
}

export const fromMinor = (minor: bigint, currency: CurrencyCode): string => {
  const exponent = exponentOf(currency)
  const negative = minor < 0n
  const magnitude = (negative ? -minor : minor).toString()
  const sign = negative ? "-" : ""
  if (exponent === 0) {
    return sign + magnitude
  }
  const padded = magnitude.padStart(exponent + 1, "0")
  const whole = padded.slice(0, padded.length - exponent)
  const fraction = padded.slice(padded.length - exponent)
  return `${sign}${whole}.${fraction}`
}

/** The figure alone, grouped for reading: `24,500` in XOF, `24,500.00` in NGN. */
export const formatAmount = (minor: bigint, currency: CurrencyCode): string => {
  const [whole, fraction] = fromMinor(minor, currency).split(".")
  const grouped = (whole ?? "").replaceAll(/\B(?=(\d{3})+(?!\d))/gu, ",")
  return fraction === undefined ? grouped : `${grouped}.${fraction}`
}

export const formatMoney = (money: Money): string =>
  `${money.currency} ${formatAmount(money.amount, money.currency)}`
