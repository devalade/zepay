import { Option, Schema } from "effect"
import { CurrencyCode, exponentOf, makeMoney, toMinor } from "@zepay/domain"
import type { Money } from "@zepay/domain"
import { currencyIsoOf } from "./wire.ts"
import type { FedapayTransaction } from "./wire.ts"

/**
 * FedaPay takes whole major units. An amount with a fraction of a unit has no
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

export const amountOf = (transaction: FedapayTransaction): Option.Option<Money> => {
  const amount = transaction.amount
  const iso = currencyIsoOf(transaction.currency)
  if (amount === null || amount === undefined || iso === undefined) {
    return Option.none()
  }
  return Option.flatMap(Schema.decodeUnknownOption(CurrencyCode)(iso), (code) =>
    Option.map(toMinor(String(amount), code), (minor) => makeMoney(minor, code))
  )
}

export const feeOf = (transaction: FedapayTransaction): Option.Option<Money> => {
  const fee = transaction.fees
  const iso = currencyIsoOf(transaction.currency)
  if (fee === null || fee === undefined || iso === undefined) {
    return Option.none()
  }
  return Option.flatMap(Schema.decodeUnknownOption(CurrencyCode)(iso), (code) =>
    Option.map(toMinor(String(fee), code), (minor) => makeMoney(minor, code))
  )
}

export const digitsOf = (phoneNumber: string): string => phoneNumber.replaceAll(/\D/g, "")
