import type { ProductView } from "@zepay/api-spec"
import { countryCurrencies } from "@zepay/core"
import type { CurrencyCode, Price, PriceInterval, ProductId } from "@zepay/domain"

export type Every = "once" | PriceInterval

export const everyLabel = { once: "Once", month: "Monthly", year: "Yearly" } as const satisfies Record<Every, string>

export const everyOf = (price: Price): Every => price.interval ?? "once"

/** `once`, `every month`, `every year`: read after an amount. */
export const howOften = (price: Price): string => (price.interval === undefined ? "once" : `every ${price.interval}`)

export const mainAmountOf = (price: Price) =>
  (price.currencyPrices.find((entry) => entry.amount.currency === price.mainCurrency) ?? price.currencyPrices[0])?.amount

export const linkOf = (id: ProductId): string => `${window.location.origin}/p/${id}`

/** A new price starts in the currency of the merchant's last product, or else of their country. */
export const firstCurrencyOf = (products: ReadonlyArray<ProductView>, country: string): CurrencyCode => {
  const newest = products.flatMap((product) => product.prices).toSorted((left, right) => (left.id < right.id ? 1 : -1))[0]
  return newest?.mainCurrency ?? countryCurrencies.get(country) ?? "NGN"
}

/** The product with the most sales, when one stands out. Money in different currencies cannot be compared, payments can. */
export const bestSellerOf = (products: ReadonlyArray<ProductView>): ProductView | undefined => {
  const [best, second] = products.toSorted((left, right) => right.sales.payments - left.sales.payments)
  return best !== undefined && best.sales.payments > (second?.sales.payments ?? 0) ? best : undefined
}
