import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import {
  CheckoutSessionId,
  CurrencyCode,
  Money,
  PaymentId,
  Price,
  PriceId,
  PriceInterval,
  PriceType,
  Product,
  ProductId,
  Timestamp
} from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { EmailAddress } from "./auth-api.ts"
import {
  productImageErrors,
  productReadErrors,
  productWriteErrors,
  publicCheckoutErrors,
  publicQuoteErrors
} from "./errors.ts"
import { PaymentMethodKind } from "./routing.ts"
import { IdempotentHeaders, cursorQuery, pageOf } from "./wire.ts"

// What the product has brought in: payments with money taken at any of its
// prices, and that money per currency, largest payment count first.
export const ProductSales = Schema.Struct({
  payments: Schema.Int,
  volume: Schema.Array(Money)
})

export type ProductSales = typeof ProductSales.Type

// A product as list and get answer it: its active prices, oldest first, and the
// cover as `imageUrl`.
export const ProductView = Schema.Struct({
  ...Product.fields,
  prices: Schema.Array(Price),
  sales: ProductSales
})

export type ProductView = typeof ProductView.Type

export const ProductPage = pageOf(ProductView)

export const PricePage = pageOf(Price)

export const ProductCreateRequest = Schema.Struct({
  /** The name your code calls it by, such as `pro`. Different in test and live only if you make it so. */
  key: Schema.optionalKey(Schema.String),
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
  imageUrl: Schema.optionalKey(Schema.String),
  active: Schema.optionalKey(Schema.Boolean)
})

export type ProductCreateRequest = typeof ProductCreateRequest.Type

export const ProductUpdateRequest = Schema.Struct({
  key: Schema.optionalKey(Schema.NullOr(Schema.String)),
  name: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  imageUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
  active: Schema.optionalKey(Schema.Boolean)
})

export type ProductUpdateRequest = typeof ProductUpdateRequest.Type

export const PriceCreateRequest = Schema.Struct({
  /** The name your code calls it by, such as `monthly`. It takes the place of the active price with that name. */
  key: Schema.optionalKey(Schema.String),
  type: PriceType,
  interval: Schema.optionalKey(PriceInterval),
  convertOtherCurrencies: Schema.optionalKey(Schema.Boolean),
  currencyPrices: Schema.NonEmptyArray(Money)
})

export type PriceCreateRequest = typeof PriceCreateRequest.Type

export const PriceUpdateRequest = Schema.Struct({
  key: Schema.optionalKey(Schema.NullOr(Schema.String)),
  active: Schema.optionalKey(Schema.Boolean),
  convertOtherCurrencies: Schema.optionalKey(Schema.Boolean)
})

export type PriceUpdateRequest = typeof PriceUpdateRequest.Type

export const CurrencyPricesReplaceRequest = Schema.Struct({
  currencyPrices: Schema.NonEmptyArray(Money)
})

export type CurrencyPricesReplaceRequest = typeof CurrencyPricesReplaceRequest.Type

export const ProductParams = Schema.Struct({ id: ProductId })

/**
 * A product's gallery: the seller's own pictures, cover first. The API returns
 * paths the Worker serves, never storage keys.
 */
export const ProductImages = Schema.Struct({
  data: Schema.Array(Schema.String)
})

export type ProductImages = typeof ProductImages.Type

/** One uploaded picture: the path the Worker serves it on. */
export const ProductImageUpload = Schema.Struct({
  url: Schema.String
})

export type ProductImageUpload = typeof ProductImageUpload.Type

/**
 * The order after a drag, or the gallery minus a removed picture, sent as the
 * whole list so a reader never sees it half-applied.
 */
export const ProductImagesReplaceRequest = Schema.Struct({
  urls: Schema.Array(Schema.String)
})

export type ProductImagesReplaceRequest = typeof ProductImagesReplaceRequest.Type

export const PriceParams = Schema.Struct({ id: PriceId })

export const PublicQuoteQuery = Schema.Struct({
  currency: Schema.optionalKey(Schema.String),
  /** The `checkout` of the page's address. */
  checkout: Schema.optionalKey(Schema.String)
})

export type PublicQuoteQuery = typeof PublicQuoteQuery.Type

export const PublicProduct = Schema.Struct({
  id: ProductId,
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
  imageUrl: Schema.optionalKey(Schema.String),
  /** Every picture the seller uploaded, cover first, in the seller's order. */
  images: Schema.Array(Schema.String)
})

export type PublicProduct = typeof PublicProduct.Type

export const QuoteAmountSource = Schema.Literals(["set", "converted"])

export type QuoteAmountSource = typeof QuoteAmountSource.Type

export const PublicQuotePrice = Schema.Struct({
  id: PriceId,
  type: PriceType,
  interval: Schema.optionalKey(PriceInterval),
  amount: Money,
  source: QuoteAmountSource,
  /** The seller's main-currency amount, when the shopper pays a converted one. */
  from: Schema.optionalKey(Money),
  rate: Schema.optionalKey(Schema.String),
  rateAsOf: Schema.optionalKey(Timestamp)
})

export type PublicQuotePrice = typeof PublicQuotePrice.Type

export const PublicCurrencyOption = Schema.Struct({
  currency: CurrencyCode,
  source: QuoteAmountSource
})

export type PublicCurrencyOption = typeof PublicCurrencyOption.Type

/**
 * One product priced for one shopper's currency. A price whose currency the
 * seller set comes before one that was converted at the live rate.
 */
export const PublicQuote = Schema.Struct({
  /** Whose product this is; the checkout names the seller, not only the item. */
  sellerName: Schema.String,
  product: PublicProduct,
  currency: CurrencyCode,
  ratesAsOf: Schema.optionalKey(Timestamp),
  currencies: Schema.NonEmptyArray(PublicCurrencyOption),
  /** The methods the seller can take in this currency; none means no payment. */
  methods: Schema.Array(PaymentMethodKind),
  prices: Schema.NonEmptyArray(PublicQuotePrice),
  /** What the merchant's app already said about this shopper, never the user ID. */
  checkout: Schema.optionalKey(
    Schema.Struct({
      email: Schema.optionalKey(Schema.String),
      returnUrl: Schema.optionalKey(Schema.String),
      priceId: Schema.optionalKey(PriceId)
    })
  )
})

export type PublicQuote = typeof PublicQuote.Type

/**
 * A shopper starts a payment from the payment page. `requestKey` is minted by
 * the page when it opens, so a double click or a retry replays one payment
 * instead of charging twice.
 */
export const PublicCheckoutRequest = Schema.Struct({
  priceId: PriceId,
  currency: CurrencyCode,
  email: Schema.optionalKey(EmailAddress),
  // A recurring price needs the shopper's explicit consent to save the method
  // and charge it each period.
  consentToSaveCard: Schema.optionalKey(Schema.Boolean),
  /** Ties the payment to the user the merchant's app made the checkout for. */
  checkoutId: Schema.optionalKey(Schema.String),
  requestKey: Schema.String.pipe(
    Schema.check(Schema.isMinLength(8)),
    Schema.check(Schema.isMaxLength(200))
  )
})

export type PublicCheckoutRequest = typeof PublicCheckoutRequest.Type

export const PublicCheckout = Schema.Struct({
  checkoutUrl: Schema.String,
  paymentId: PaymentId,
  /** The payment page confirms through this capability, not the URL alone. */
  sessionId: CheckoutSessionId
})

export type PublicCheckout = typeof PublicCheckout.Type

/**
 * A seller's catalog. Every call needs a merchant key, except the quote, which
 * a payment page reads with no credential.
 */
export const ProductsGroup = HttpApiGroup.make("products")
  .add(
    HttpApiEndpoint.post("create", "/products", {
      headers: IdempotentHeaders,
      payload: ProductCreateRequest.pipe(HttpApiSchema.asJson()),
      success: Product.pipe(HttpApiSchema.status(201)),
      error: productWriteErrors
    }),
    HttpApiEndpoint.get("list", "/products", {
      query: cursorQuery,
      success: ProductPage,
      error: productReadErrors
    }),
    HttpApiEndpoint.get("get", "/products/:id", {
      params: ProductParams,
      success: ProductView,
      error: productReadErrors
    }),
    HttpApiEndpoint.patch("update", "/products/:id", {
      params: ProductParams,
      headers: IdempotentHeaders,
      payload: ProductUpdateRequest.pipe(HttpApiSchema.asJson()),
      success: Product,
      error: productWriteErrors
    }),
    HttpApiEndpoint.delete("remove", "/products/:id", {
      params: ProductParams,
      headers: IdempotentHeaders,
      success: Product,
      error: productWriteErrors
    }),
    HttpApiEndpoint.post("createPrice", "/products/:id/prices", {
      params: ProductParams,
      headers: IdempotentHeaders,
      payload: PriceCreateRequest.pipe(HttpApiSchema.asJson()),
      success: Price.pipe(HttpApiSchema.status(201)),
      error: productWriteErrors
    }),
    HttpApiEndpoint.get("listPrices", "/products/:id/prices", {
      params: ProductParams,
      query: cursorQuery,
      success: PricePage,
      error: productReadErrors
    }),
    HttpApiEndpoint.get("listImages", "/products/:id/images", {
      params: ProductParams,
      success: ProductImages,
      error: productReadErrors
    }),
    HttpApiEndpoint.put("replaceImages", "/products/:id/images", {
      params: ProductParams,
      headers: IdempotentHeaders,
      payload: ProductImagesReplaceRequest.pipe(HttpApiSchema.asJson()),
      success: ProductImages,
      error: productImageErrors
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)

export const PricesGroup = HttpApiGroup.make("prices")
  .add(
    HttpApiEndpoint.patch("update", "/prices/:id", {
      params: PriceParams,
      headers: IdempotentHeaders,
      payload: PriceUpdateRequest.pipe(HttpApiSchema.asJson()),
      success: Price,
      error: productWriteErrors
    }),
    HttpApiEndpoint.delete("remove", "/prices/:id", {
      params: PriceParams,
      headers: IdempotentHeaders,
      success: Price,
      error: productWriteErrors
    }),
    HttpApiEndpoint.put("replaceCurrencyPrices", "/prices/:id/currency_prices", {
      params: PriceParams,
      headers: IdempotentHeaders,
      payload: CurrencyPricesReplaceRequest.pipe(HttpApiSchema.asJson()),
      success: Price,
      error: productWriteErrors
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)

export const PublicProductsGroup = HttpApiGroup.make("publicProducts")
  .add(
    HttpApiEndpoint.get("quote", "/public/products/:id/quote", {
      params: ProductParams,
      query: PublicQuoteQuery,
      success: PublicQuote,
      error: publicQuoteErrors
    }),
    HttpApiEndpoint.post("pay", "/public/products/:id/pay", {
      params: ProductParams,
      payload: PublicCheckoutRequest.pipe(HttpApiSchema.asJson()),
      success: PublicCheckout.pipe(HttpApiSchema.status(201)),
      error: publicCheckoutErrors
    })
  )
  .prefix("/v1")
