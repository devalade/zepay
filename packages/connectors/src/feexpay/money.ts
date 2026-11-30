import { Option, Schema } from "effect"
import { CurrencyCode, exponentOf, makeMoney, toMinor } from "@zepay/domain"
import type { Money } from "@zepay/domain"

/**
 * FeexPay takes whole major units. An amount with a fraction of a unit has no
 * exact representation and is refused rather than rounded.
 */
export const wholeAmountOf = (money: Money): Option.Option<number> => {
  const divisor = 10n ** BigInt(exponentOf(money.currency))
  if (money.amount < 0n || money.amount % divisor !== 0n) {
    return Option.none()
  }
  const whole = money.amount / divisor
  return whole <= BigInt(Number.MAX_SAFE_INTEGER) ? Option.some(Number(whole)) : Option.none()
}

export const moneyFrom = (value: string | number, currency: string): Option.Option<Money> =>
  Option.flatMap(Schema.decodeUnknownOption(CurrencyCode)(currency), (code) =>
    Option.map(toMinor(typeof value === "number" ? String(value) : value, code), (amount) => makeMoney(amount, code))
  )

/** FeexPay wants the country code included and no `+` or spacing. */
export const digitsOf = (phoneNumber: string): string => phoneNumber.replaceAll(/\D/g, "")
