import { Schema } from "effect"
import { PriceId, ProductId } from "../ids.ts"
import { CurrencyCode } from "../money.ts"

export class ProductNotFound extends Schema.TaggedError<ProductNotFound>()("ProductNotFound", {
  productId: ProductId
}) {}

export class PriceNotFound extends Schema.TaggedError<PriceNotFound>()("PriceNotFound", {
  priceId: PriceId
}) {}

/**
 * The seller did not set a price in this currency and turned conversion off,
 * so there is no amount a shopper in this currency may pay.
 */
export class CurrencyNotOffered extends Schema.TaggedError<CurrencyNotOffered>()("CurrencyNotOffered", {
  currency: CurrencyCode
}) {}

/**
 * No exchange rate younger than 24 hours exists, so a price that relies on
 * conversion cannot be shown right now.
 */
export class RatesUnavailable extends Schema.TaggedError<RatesUnavailable>()("RatesUnavailable", {}) {}

export const SellingError = Schema.Union([ProductNotFound, PriceNotFound, CurrencyNotOffered, RatesUnavailable])

export type SellingError = typeof SellingError.Type
