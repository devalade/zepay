import { Option, Schema } from "effect"
import { CurrencyCode, makeMoney } from "@zepay/domain"
import type { Money } from "@zepay/domain"

const maxSafe = BigInt(Number.MAX_SAFE_INTEGER)

/** Paystack takes minor units as a JSON number, so an amount beyond the safe integer range is refused, never rounded. */
export const toMinorUnits = (money: Money): Option.Option<number> =>
  money.amount >= 0n && money.amount <= maxSafe ? Option.some(Number(money.amount)) : Option.none()

export const toMoney = (amount: number, currency: string): Option.Option<Money> =>
  Number.isSafeInteger(amount)
    ? Option.map(Schema.decodeUnknownOption(CurrencyCode)(currency), (code) => makeMoney(BigInt(amount), code))
    : Option.none()
