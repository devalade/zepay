import { Option, Schema } from "effect"
import { CurrencyCode, fromMinor, makeMoney, toMinor } from "@zepay/domain"
import type { Money } from "@zepay/domain"

/** pawaPay takes a major-unit decimal string with no trailing zeros. */
export const majorAmountOf = (money: Money): string => {
  const exact = fromMinor(money.amount, money.currency)
  return exact.includes(".") ? exact.replace(/\.?0+$/, "") : exact
}

export const moneyFrom = (value: string | number, currency: string): Option.Option<Money> =>
  Option.flatMap(Schema.decodeUnknownOption(CurrencyCode)(currency), (code) =>
    Option.map(toMinor(typeof value === "number" ? String(value) : value, code), (amount) => makeMoney(amount, code))
  )

/** pawaPay wants the country code included and no `+` or spacing. */
export const digitsOf = (phoneNumber: string): string => phoneNumber.replaceAll(/\D/g, "")
