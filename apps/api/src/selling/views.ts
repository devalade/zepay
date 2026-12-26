import { Effect } from "effect"
import type { ProductView } from "@zepay/api-spec"
import { makeMoney } from "@zepay/domain"
import type { MerchantId } from "@zepay/domain"
import {
  activeCurrencyPriceRowsOfProducts,
  activePriceRowsOfProducts,
  coverRowsOf,
  currencyPricesOf,
  decodeCurrency,
  priceOf,
  productOf,
  salesRowsOf
} from "../db/catalog.ts"
import type { ProductRow } from "../db/catalog.ts"

/** The first gallery picture when there is a gallery, else the stored picture. */
export const withCovers = (
  db: D1Database,
  rows: ReadonlyArray<ProductRow>
): Effect.Effect<ReadonlyArray<ProductRow>> =>
  Effect.map(coverRowsOf(db, rows.map((row) => row.id)), (covers) => {
    const coverOf = new Map(covers.map((cover) => [cover.product_id, cover.url]))
    return rows.map((row) => ({ ...row, image_url: coverOf.get(row.id) ?? row.image_url }))
  })

/** Four queries for the whole page, however many products it holds. */
export const productViewsOf = (
  db: D1Database,
  merchantId: MerchantId,
  rows: ReadonlyArray<ProductRow>
): Effect.Effect<ReadonlyArray<ProductView>> =>
  Effect.gen(function* () {
    const ids = rows.map((row) => row.id)
    const covered = yield* withCovers(db, rows)
    const prices = yield* activePriceRowsOfProducts(db, ids)
    const currencyPrices = Map.groupBy(yield* activeCurrencyPriceRowsOfProducts(db, ids), (row) => row.price_id)
    const sales = Map.groupBy(yield* salesRowsOf(db, merchantId, ids), (row) => row.product_id)
    return covered.map((row) => {
      const sold = sales.get(row.id) ?? []
      return {
        ...productOf(row),
        prices: prices.flatMap((price) =>
          price.product_id === row.id
            ? [priceOf(price, currencyPricesOf(currencyPrices.get(price.id) ?? []))]
            : []
        ),
        sales: {
          payments: sold.reduce((total, entry) => total + entry.payments, 0),
          volume: sold.map((entry) => makeMoney(BigInt(entry.volume_minor), decodeCurrency(entry.currency)))
        }
      }
    })
  })
