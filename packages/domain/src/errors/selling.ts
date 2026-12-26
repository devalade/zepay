import { Schema } from "effect"
import { CheckoutSessionId, PriceId, ProductId } from "../ids.ts"
import { CurrencyCode } from "../money.ts"

export class ProductNotFound extends Schema.TaggedError<ProductNotFound>()("ProductNotFound", {
  productId: ProductId
}) {}

/** Without a price id, the product has no active price at all. */
export class PriceNotFound extends Schema.TaggedError<PriceNotFound>()("PriceNotFound", {
  priceId: Schema.optionalKey(PriceId)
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

/**
 * The seller's picture is bigger than the marketplace accepts, so it is
 * refused before it reaches storage.
 */
export class ImageTooLarge extends Schema.TaggedError<ImageTooLarge>()("ImageTooLarge", {
  bytes: Schema.Int,
  maxBytes: Schema.Int
}) {}

/**
 * The picture is not a JPEG, PNG or WebP, whatever its name says. The format
 * is read from the bytes themselves.
 */
export class ImageTypeNotAllowed extends Schema.TaggedError<ImageTypeNotAllowed>()(
  "ImageTypeNotAllowed",
  { kind: Schema.String }
) {}

/**
 * The hosted checkout was opened with an id that names no session. The page
 * treats it like a link that was never valid.
 */
export class CheckoutSessionNotFound extends Schema.TaggedError<CheckoutSessionNotFound>()(
  "CheckoutSessionNotFound",
  { sessionId: CheckoutSessionId }
) {}

/**
 * The session was real, but its hour has passed. Its payment can no longer be
 * read or paid from the page.
 */
export class CheckoutSessionExpired extends Schema.TaggedError<CheckoutSessionExpired>()(
  "CheckoutSessionExpired",
  { sessionId: CheckoutSessionId }
) {}

/**
 * A payment page was opened with a checkout that is unknown, older than a day or
 * made for another product. Only the merchant's app can make a new one.
 */
export class CheckoutLinkInvalid extends Schema.TaggedError<CheckoutLinkInvalid>()("CheckoutLinkInvalid", {}) {}

export const SellingError = Schema.Union([
  ProductNotFound,
  PriceNotFound,
  CurrencyNotOffered,
  RatesUnavailable,
  ImageTooLarge,
  ImageTypeNotAllowed,
  CheckoutSessionNotFound,
  CheckoutSessionExpired,
  CheckoutLinkInvalid
])

export type SellingError = typeof SellingError.Type
