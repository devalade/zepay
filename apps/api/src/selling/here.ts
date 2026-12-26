import { CurrentKeyMode, CurrentMerchant } from "@zepay/api-spec"
import { PriceNotFound, ProductNotFound } from "@zepay/domain"
import type { PriceId, ProductId } from "@zepay/domain"
import { Effect } from "effect"
import { findPrice, findProduct } from "../db/catalog.ts"

/** The merchant's product in the mode the request is in. One from the other mode is not found. */
export const productHere = (db: D1Database, productId: ProductId) =>
  Effect.gen(function* () {
    const product = yield* findProduct(db, yield* CurrentMerchant, productId)
    return product === undefined || product.mode !== (yield* CurrentKeyMode)
      ? yield* Effect.fail(new ProductNotFound({ productId }))
      : product
  })

export const priceHere = (db: D1Database, priceId: PriceId) =>
  Effect.gen(function* () {
    const price = yield* findPrice(db, yield* CurrentMerchant, priceId)
    return price === undefined || price.mode !== (yield* CurrentKeyMode)
      ? yield* Effect.fail(new PriceNotFound({ priceId }))
      : price
  })
