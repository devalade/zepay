import { Schema } from "effect"
import { PriceId, ProductId } from "../ids.ts"
import { CurrencyCode, Money } from "../money.ts"
import { Timestamp } from "../time.ts"

export const PriceType = Schema.Literals(["one_time", "recurring"])

export type PriceType = typeof PriceType.Type

export const PriceInterval = Schema.Literals(["month", "year"])

export type PriceInterval = typeof PriceInterval.Type

/**
 * The amount a seller set for one currency. Shoppers in that currency pay
 * exactly this; the money itself names the currency, so a row cannot carry two.
 */
export const CurrencyPrice = Schema.Struct({
  priceId: PriceId,
  amount: Money
})

export type CurrencyPrice = typeof CurrencyPrice.Type

export const Price = Schema.Struct({
  id: PriceId,
  productId: ProductId,
  /** The name the merchant's own code calls it by. */
  key: Schema.optionalKey(Schema.String),
  type: PriceType,
  interval: Schema.optionalKey(PriceInterval),
  // The first currency price the seller created stays the main currency even
  // when the set is replaced, as long as it is still in the set.
  mainCurrency: CurrencyCode,
  convertOtherCurrencies: Schema.Boolean,
  active: Schema.Boolean,
  currencyPrices: Schema.Array(CurrencyPrice).pipe(Schema.check(Schema.isNonEmpty())),
  createdAt: Timestamp,
  updatedAt: Timestamp
})

export type Price = typeof Price.Type
