import { Schema } from "effect"
import { PriceId, ProductId, Timestamp, makeMoney } from "@zepay/domain"
import type { CurrencyCode, Price } from "@zepay/domain"
import type { RateSnapshot } from "../../src/pricing/rates.ts"

export const priceId = Schema.decodeSync(PriceId)("price_01ARZ3NDEKTSV4RRFFQ69G5FAV")
export const productId = Schema.decodeSync(ProductId)("prod_01ARZ3NDEKTSV4RRFFQ69G5FAV")
export const at = Schema.decodeSync(Timestamp)("2026-01-01T00:00:00.000Z")

export const snapshot = (
  quotes: ReadonlyArray<readonly [CurrencyCode, string]>,
  asOf = at
): RateSnapshot => ({
  base: "USD",
  asOf,
  quotes: quotes.map(([currency, perUsd]) => ({ currency, perUsd }))
})

export const price = (options: {
  readonly currencyPrices: ReadonlyArray<readonly [CurrencyCode, bigint]>
  readonly mainCurrency?: CurrencyCode
  readonly convertOtherCurrencies?: boolean
  readonly type?: Price["type"]
}): Price => {
  const [first, ...rest] = options.currencyPrices.map(([currency, amount]) => ({
    priceId,
    amount: makeMoney(amount, currency)
  }))
  if (first === undefined) {
    throw new Error("a test price needs at least one currency price")
  }
  return {
    id: priceId,
    productId,
    type: options.type ?? "one_time",
    mainCurrency: options.mainCurrency ?? options.currencyPrices[0]?.[0] ?? "NGN",
    convertOtherCurrencies: options.convertOtherCurrencies ?? true,
    active: true,
    currencyPrices: [first, ...rest],
    createdAt: at,
    updatedAt: at
  }
}
