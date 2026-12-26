import { countryCurrencies } from "@zepay/core"
import type { CurrencyCode } from "@zepay/domain"

/** How phone numbers work in a country whose wallets can be paid. */
interface Numbering {
  readonly code: string
  /** Digits after the country code. */
  readonly lengths: ReadonlyArray<number>
  /** People write a 0 in front that is dropped from abroad. */
  readonly dropsZero: boolean
  readonly example: string
}

const numbering: ReadonlyMap<string, Numbering> = new Map([
  ["BF", { code: "226", lengths: [8], dropsZero: false, example: "70 12 34 56" }],
  ["BJ", { code: "229", lengths: [10, 8], dropsZero: false, example: "01 97 12 34 56" }],
  ["CG", { code: "242", lengths: [9], dropsZero: false, example: "06 612 34 56" }],
  ["CI", { code: "225", lengths: [10], dropsZero: false, example: "07 07 12 34 56" }],
  ["CM", { code: "237", lengths: [9], dropsZero: false, example: "6 71 23 45 67" }],
  ["GH", { code: "233", lengths: [9], dropsZero: true, example: "024 123 4567" }],
  ["KE", { code: "254", lengths: [9], dropsZero: true, example: "0712 345 678" }],
  ["NG", { code: "234", lengths: [10], dropsZero: true, example: "0803 123 4567" }],
  ["RW", { code: "250", lengths: [9], dropsZero: true, example: "0788 123 456" }],
  ["SN", { code: "221", lengths: [9], dropsZero: false, example: "77 123 45 67" }],
  ["UG", { code: "256", lengths: [9], dropsZero: true, example: "0772 123 456" }],
  ["ZM", { code: "260", lengths: [9], dropsZero: true, example: "0966 123 456" }]
])

export const numberingOf = (country: string): Numbering | undefined => numbering.get(country)

export const currencyOf = (country: string): CurrencyCode | undefined => countryCurrencies.get(country)

/** The full number with its country code, or undefined when it cannot be one of that country. */
export const phoneOf = (country: string, typed: string): string | undefined => {
  const digits = typed.replaceAll(/\D/gu, "")
  const rules = numbering.get(country)
  if (rules === undefined) {
    return digits.length >= 8 ? `+${digits}` : undefined
  }
  const { code, lengths, dropsZero } = rules
  const abroad = typed.trim().startsWith("+") || digits.startsWith("00")
  const whole = digits.startsWith("00") ? digits.slice(2) : digits
  const hasCode = whole.startsWith(code) && (abroad || !lengths.includes(whole.length))
  if (abroad && !hasCode) {
    return undefined
  }
  const local = hasCode ? whole.slice(code.length) : whole
  const own = dropsZero && local.startsWith("0") ? local.slice(1) : local
  return lengths.includes(own.length) ? `+${code}${own}` : undefined
}
