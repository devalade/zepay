import { DateTime, Effect, Option, Predicate, Result, Schema } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentMerchant, PaymentCreateRequest, ZepayApi } from "@zepay/api-spec"
import type {
  PriceCreateRequest,
  PublicCheckout,
  PublicQuote,
  PublicQuotePrice,
  ProductUpdateRequest
} from "@zepay/api-spec"
import {
  CheckoutSessionId,
  CurrencyNotOffered,
  IdempotencyConflict,
  IdGenerator,
  PriceNotFound,
  ProductNotFound,
  RatesUnavailable,
  ValidationFailed
} from "@zepay/domain"
import type { CurrencyCode, MerchantId, Price } from "@zepay/domain"
import type { DisplayedAmount, PriceDraft, RateSnapshot } from "@zepay/core"
import {
  currencyOffers,
  displayAmount,
  displayCurrencyFor,
  mainCurrencyOf,
  normalizeCurrency,
  priceDraftIssues,
  productDraftIssues
} from "@zepay/core"
import { Bindings } from "../env.ts"
import { RatesService } from "../rates/service.ts"
import { nowIso } from "../time.ts"
import { openCheckout } from "../selling/checkouts.ts"
import type { CheckoutRow } from "../db/checkouts.ts"
import { claimIdempotency, run } from "./payments.ts"
import { checkoutUrlOf, expiresAtOf } from "./checkout.ts"
import { originOf } from "./origin.ts"
import { intentOf, requestHash, send } from "../payments/client.ts"
import { payableMethods } from "../payments/authorize.ts"
import { findMerchant, hasLiveSecretKey } from "../db/merchants.ts"
import { findCheckoutSessionByKey, insertCheckoutSession } from "../db/checkout-sessions.ts"
import type { CheckoutSessionRow } from "../db/checkout-sessions.ts"
import {
  completeIdempotency,
  findIdempotency,
  reservedStatusCode
} from "../db/idempotency.ts"
import {
  currencyPriceRowsOf,
  currencyPricesOf,
  decodeCurrency,
  decodeMerchantId,
  decodePaymentId,
  decodePriceId,
  decodeProductId,
  findActiveProduct,
  findPrice,
  findProduct,
  imageRowsOf,
  insertPriceWithCurrencies,
  insertProduct,
  listProducts,
  priceOf,
  priceRowsOf,
  productOf,
  replaceCurrencyPrices,
  replaceProductImages,
  updatePrice,
  updateProduct
} from "../db/catalog.ts"
import { keyOfMediaUrl } from "../media/store.ts"
import { productViewsOf } from "../selling/views.ts"
import type { CurrencyPriceWrite, PriceRow, ProductRow } from "../db/catalog.ts"

const decodeCheckoutSessionId = Schema.decodeUnknownSync(CheckoutSessionId)

const issueList = (
  issues: ReadonlyArray<{ readonly path: ReadonlyArray<string>; readonly message: string }>
): Effect.Effect<void, ValidationFailed> => {
  const [first, ...rest] = issues
  if (first === undefined) {
    return Effect.void
  }
  return Effect.fail(
    new ValidationFailed({ issues: [{ path: [...first.path], message: first.message }, ...rest] })
  )
}

const currencyWrites = (
  currencies: ReadonlyArray<{ readonly currency: CurrencyCode; readonly amount: bigint }>
): ReadonlyArray<CurrencyPriceWrite> =>
  currencies.map((money) => ({ currency: money.currency, amountMinor: money.amount }))

/**
 * A seller may also paste a picture hosted elsewhere. Only an https link is
 * accepted, so a page never mixes a secure product with an insecure picture.
 */
const isHttpsLink = (url: string): boolean => url.startsWith("https://") && URL.canParse(url)

const updatedProductRow = (
  current: ProductRow,
  at: string,
  update: ProductUpdateRequest
): Effect.Effect<ProductRow, ValidationFailed> =>
  Effect.gen(function* () {
    const name = update.name === undefined ? current.name : update.name.trim()
    const description = update.description === undefined ? current.description : update.description
    const imageUrl = update.imageUrl === undefined ? current.image_url : update.imageUrl
    yield* issueList(
      productDraftIssues({
        name,
        description: description ?? undefined,
        imageUrl: imageUrl ?? undefined
      })
    )
    return {
      ...current,
      name,
      description,
      image_url: imageUrl,
      active: update.active === undefined ? current.active : update.active ? 1 : 0,
      updated_at: at
    }
  })

const priceDraftOf = (payload: PriceCreateRequest): PriceDraft => ({
  type: payload.type,
  interval: payload.interval,
  convertOtherCurrencies: payload.convertOtherCurrencies ?? true,
  currencyPrices: payload.currencyPrices.map((money) => ({
    currency: money.currency,
    amountMinor: money.amount
  }))
})

const priceView = (db: D1Database, row: PriceRow): Effect.Effect<Price> =>
  Effect.map(currencyPriceRowsOf(db, decodePriceId(row.id)), (rows) =>
    priceOf(row, currencyPricesOf(rows))
  )

/** `request.cf` is Cloudflare's edge metadata; a local run simply carries none. */
const countryOf = (request: HttpServerRequest.HttpServerRequest): string | undefined => {
  const source: unknown = request.source
  if (!Predicate.isObject(source)) {
    return undefined
  }
  const cf = source["cf"]
  if (!Predicate.isObject(cf)) {
    return undefined
  }
  const country = cf["country"]
  return typeof country === "string" && country.length > 0 ? country : undefined
}

/** What the page may know of the record; the user ID stays on the server. */
const quotedCheckout = (row: CheckoutRow): NonNullable<PublicQuote["checkout"]> => ({
  ...(row.email === null ? undefined : { email: row.email }),
  ...(row.return_url === null ? undefined : { returnUrl: row.return_url }),
  ...(row.price_id === null ? undefined : { priceId: decodePriceId(row.price_id) })
})

/** A checkout charges in the mode of the key that made it. */
const chargeModeOf = (db: D1Database, merchantId: MerchantId, checkout: CheckoutRow | undefined) =>
  checkout === undefined
    ? publicKeyModeOf(db, merchantId)
    : Effect.succeed(checkout.key_mode === "live" ? ("live" as const) : ("test" as const))

/** The payment page holds no key, so it charges live once the seller has a live one. */
const publicKeyModeOf = (db: D1Database, merchantId: MerchantId) =>
  Effect.map(hasLiveSecretKey(db, merchantId), (live) => (live ? "live" as const : "test" as const))

const displayCurrencyOf = (
  request: HttpServerRequest.HttpServerRequest,
  requested: string | undefined
): Effect.Effect<CurrencyCode, ValidationFailed> => {
  if (requested === undefined) {
    return Effect.succeed(displayCurrencyFor(countryOf(request), Option.none()))
  }
  const normalized = normalizeCurrency(requested)
  return Option.isSome(normalized)
    ? Effect.succeed(displayCurrencyFor(countryOf(request), normalized))
    : Effect.fail(
        new ValidationFailed({
          issues: [{ path: ["currency"], message: "is not a currency Zepay supports" }]
        })
      )
}

const quoteEntry = (price: Price, displayed: DisplayedAmount): PublicQuotePrice => {
  const base = {
    id: price.id,
    type: price.type,
    amount: displayed.amount,
    source: displayed.source
  }
  const converted =
    displayed.source === "converted"
      ? price.currencyPrices.find((entry) => entry.amount.currency === price.mainCurrency)?.amount
      : undefined
  const withInterval = price.interval === undefined ? base : { ...base, interval: price.interval }
  const withFrom = converted === undefined ? withInterval : { ...withInterval, from: converted }
  return displayed.rate === undefined || displayed.rateAsOf === undefined
    ? withFrom
    : { ...withFrom, rate: displayed.rate, rateAsOf: displayed.rateAsOf }
}

const publicProductOf = (
  product: ProductRow,
  images: ReadonlyArray<string>
): PublicQuote["product"] => {
  const base = { id: decodeProductId(product.id), name: product.name, images: [...images] }
  const withDescription =
    product.description === null ? base : { ...base, description: product.description }
  const cover = images[0] ?? product.image_url ?? undefined
  return cover === undefined ? withDescription : { ...withDescription, imageUrl: cover }
}

// Every active price in the shopper's currency, seller-set amounts first. A
// price that cannot offer the currency is left out; when none can, the quote
// says whether a currency price is missing or the rate is.
const quote = (
  db: D1Database,
  product: ProductRow,
  sellerName: string,
  currency: CurrencyCode,
  rates: RateSnapshot | undefined,
  images: ReadonlyArray<string>,
  methods: PublicQuote["methods"]
): Effect.Effect<PublicQuote, CurrencyNotOffered | PriceNotFound | RatesUnavailable> =>
  Effect.gen(function* () {
    const productId = decodeProductId(product.id)
    const rows = (yield* priceRowsOf(db, productId)).filter((row) => row.active === 1)
    if (rows.length === 0) {
      return yield* Effect.fail(new PriceNotFound({}))
    }
    const prices: Array<Price> = []
    for (const row of rows) {
      prices.push(priceOf(row, currencyPricesOf(yield* currencyPriceRowsOf(db, decodePriceId(row.id)))))
    }
    const set: Array<PublicQuotePrice> = []
    const converted: Array<PublicQuotePrice> = []
    let ratesMissing = false
    for (const price of prices) {
      const displayed = displayAmount(price, currency, rates)
      if (Result.isFailure(displayed)) {
        if (displayed.failure._tag === "RatesUnavailable") {
          ratesMissing = true
        }
        continue
      }
      const entry = quoteEntry(price, displayed.success)
      if (displayed.success.source === "set") {
        set.push(entry)
      } else {
        converted.push(entry)
      }
    }
    const [first, ...rest] = [...set, ...converted]
    if (first === undefined) {
      return yield* Effect.fail(
        ratesMissing ? new RatesUnavailable() : new CurrencyNotOffered({ currency })
      )
    }
    const [offer, ...otherOffers] = currencyOffers(prices, rates)
    if (offer === undefined) {
      return yield* Effect.fail(new CurrencyNotOffered({ currency }))
    }
    const base: PublicQuote = {
      sellerName,
      product: publicProductOf(product, images),
      currency,
      currencies: [offer, ...otherOffers],
      methods,
      prices: [first, ...rest]
    }
    const convertedAt = converted.find((entry) => entry.rateAsOf !== undefined)?.rateAsOf
    return convertedAt === undefined ? base : { ...base, ratesAsOf: convertedAt }
  })

export const ProductsLive = HttpApiBuilder.group(ZepayApi, "products", (handlers) =>
  handlers
    .handle("create", ({ payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const ids = yield* IdGenerator
          yield* issueList(
            productDraftIssues({
              name: payload.name,
              description: payload.description,
              imageUrl: payload.imageUrl
            })
          )
          const at = yield* nowIso
          const row: ProductRow = {
            id: yield* ids.productId(),
            merchant_id: merchantId,
            name: payload.name.trim(),
            description: payload.description ?? null,
            image_url: payload.imageUrl ?? null,
            active: payload.active === false ? 0 : 1,
            created_at: at,
            updated_at: at
          }
          yield* insertProduct(env.DB, row)
          if (payload.imageUrl !== undefined) {
            yield* replaceProductImages(
              env.DB,
              decodeProductId(row.id),
              [payload.imageUrl],
              at
            )
          }
          return productOf(row)
        })
      )
    )
    .handle("list", ({ query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const limit = query.limit ?? 20
          const rows = yield* listProducts(env.DB, merchantId, limit + 1, query.cursor)
          const visible = rows.slice(0, limit)
          const last = visible.at(-1)
          const data = yield* productViewsOf(env.DB, merchantId, visible)
          return rows.length > limit && last !== undefined
            ? { data, hasMore: true, nextCursor: last.id }
            : { data, hasMore: false }
        })
      )
    )
    .handle("get", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const row = yield* findProduct(env.DB, merchantId, params.id)
          if (row === undefined) {
            return yield* Effect.fail(new ProductNotFound({ productId: params.id }))
          }
          const [view] = yield* productViewsOf(env.DB, merchantId, [row])
          if (view === undefined) {
            return yield* Effect.fail(new ProductNotFound({ productId: params.id }))
          }
          return view
        })
      )
    )
    .handle("update", ({ params, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const current = yield* findProduct(env.DB, merchantId, params.id)
          if (current === undefined) {
            return yield* Effect.fail(new ProductNotFound({ productId: params.id }))
          }
          const next = yield* updatedProductRow(current, yield* nowIso, payload)
          yield* updateProduct(env.DB, next)
          return productOf(next)
        })
      )
    )
    .handle("remove", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const current = yield* findProduct(env.DB, merchantId, params.id)
          if (current === undefined) {
            return yield* Effect.fail(new ProductNotFound({ productId: params.id }))
          }
          const next: ProductRow = { ...current, active: 0, updated_at: yield* nowIso }
          yield* updateProduct(env.DB, next)
          return productOf(next)
        })
      )
    )
    .handle("createPrice", ({ params, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const ids = yield* IdGenerator
          const product = yield* findProduct(env.DB, merchantId, params.id)
          if (product === undefined) {
            return yield* Effect.fail(new ProductNotFound({ productId: params.id }))
          }
          const draft = priceDraftOf(payload)
          yield* issueList(priceDraftIssues(draft))
          const [first] = draft.currencyPrices
          if (first === undefined) {
            return yield* Effect.fail(
              new ValidationFailed({
                issues: [{ path: ["currencyPrices"], message: "set at least one currency price" }]
              })
            )
          }
          const at = yield* nowIso
          const row: PriceRow = {
            id: yield* ids.priceId(),
            product_id: product.id,
            type: payload.type,
            interval: payload.type === "recurring" ? (payload.interval ?? null) : null,
            main_currency: first.currency,
            convert_other_currencies: draft.convertOtherCurrencies ? 1 : 0,
            active: 1,
            created_at: at,
            updated_at: at
          }
          yield* insertPriceWithCurrencies(env.DB, row, draft.currencyPrices)
          return yield* priceView(env.DB, row)
        })
      )
    )
    .handle("listPrices", ({ params, query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const product = yield* findProduct(env.DB, merchantId, params.id)
          if (product === undefined) {
            return yield* Effect.fail(new ProductNotFound({ productId: params.id }))
          }
          const limit = query.limit ?? 20
          const cursor = query.cursor
          const rows = yield* priceRowsOf(env.DB, params.id)
          const remaining = cursor === undefined ? rows : rows.filter((row) => row.id > cursor)
          const visible = remaining.slice(0, limit)
          const last = visible.at(-1)
          const data = yield* Effect.forEach(visible, (row) => priceView(env.DB, row))
          return remaining.length > limit && last !== undefined
            ? { data, hasMore: true, nextCursor: last.id }
            : { data, hasMore: false }
        })
      )
    )
    .handle("listImages", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const product = yield* findProduct(env.DB, merchantId, params.id)
          if (product === undefined) {
            return yield* Effect.fail(new ProductNotFound({ productId: params.id }))
          }
          const rows = yield* imageRowsOf(env.DB, params.id)
          return { data: rows.map((row) => row.url) }
        })
      )
    )
    .handle("replaceImages", ({ params, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const product = yield* findProduct(env.DB, merchantId, params.id)
          if (product === undefined) {
            return yield* Effect.fail(new ProductNotFound({ productId: params.id }))
          }
          const rows = yield* imageRowsOf(env.DB, params.id)
          const known = new Set(rows.map((row) => row.url))
          const prefix = `${merchantId}/${params.id}/`
          const accepted = payload.urls.every((url) => {
            if (known.has(url)) {
              return true
            }
            const key = keyOfMediaUrl(url)
            return key !== undefined && key.startsWith(prefix) ? true : isHttpsLink(url)
          })
          if (!accepted || new Set(payload.urls).size !== payload.urls.length) {
            return yield* Effect.fail(
              new ValidationFailed({
                issues: [
                  {
                    path: ["urls"],
                    message: "must be pictures this product already has, once each, or an https link"
                  }
                ]
              })
            )
          }
          yield* replaceProductImages(env.DB, params.id, payload.urls, yield* nowIso)
          return { data: payload.urls }
        })
      )
    )
)

export const PricesLive = HttpApiBuilder.group(ZepayApi, "prices", (handlers) =>
  handlers
    .handle("update", ({ params, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const row = yield* findPrice(env.DB, merchantId, params.id)
          if (row === undefined) {
            return yield* Effect.fail(new PriceNotFound({ priceId: params.id }))
          }
          const next: PriceRow = {
            ...row,
            convert_other_currencies:
              payload.convertOtherCurrencies === undefined
                ? row.convert_other_currencies
                : payload.convertOtherCurrencies
                  ? 1
                  : 0,
            active: payload.active === undefined ? row.active : payload.active ? 1 : 0,
            updated_at: yield* nowIso
          }
          yield* updatePrice(env.DB, next)
          return yield* priceView(env.DB, next)
        })
      )
    )
    .handle("remove", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const row = yield* findPrice(env.DB, merchantId, params.id)
          if (row === undefined) {
            return yield* Effect.fail(new PriceNotFound({ priceId: params.id }))
          }
          const next: PriceRow = { ...row, active: 0, updated_at: yield* nowIso }
          yield* updatePrice(env.DB, next)
          return yield* priceView(env.DB, next)
        })
      )
    )
    .handle("replaceCurrencyPrices", ({ params, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const row = yield* findPrice(env.DB, merchantId, params.id)
          if (row === undefined) {
            return yield* Effect.fail(new PriceNotFound({ priceId: params.id }))
          }
          const draft: PriceDraft = {
            type: row.type === "recurring" ? "recurring" : "one_time",
            interval: row.interval === null ? undefined : row.interval === "year" ? "year" : "month",
            convertOtherCurrencies: row.convert_other_currencies === 1,
            currencyPrices: currencyWrites(payload.currencyPrices)
          }
          yield* issueList(priceDraftIssues(draft))
          const at = yield* nowIso
          yield* replaceCurrencyPrices(env.DB, params.id, draft.currencyPrices, at)
          const next: PriceRow = {
            ...row,
            main_currency: mainCurrencyOf(decodeCurrency(row.main_currency), draft.currencyPrices),
            updated_at: at
          }
          yield* updatePrice(env.DB, next)
          return yield* priceView(env.DB, next)
        })
      )
    )
)

export const PublicProductsLive = HttpApiBuilder.group(ZepayApi, "publicProducts", (handlers) =>
  handlers
    .handle("quote", ({ params, query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const request = yield* HttpServerRequest.HttpServerRequest
          const product = yield* findActiveProduct(env.DB, params.id)
          if (product === undefined) {
            return yield* Effect.fail(new ProductNotFound({ productId: params.id }))
          }
          const checkout =
            query.checkout === undefined ? undefined : yield* openCheckout(env.DB, query.checkout, product.id)
          const currency = yield* displayCurrencyOf(request, query.currency)
          const rates = yield* RatesService.pipe(
            Effect.flatMap((service) => service.snapshot()),
            Effect.catchTag("RatesUnavailable", () => Effect.succeed(undefined))
          )
          const merchantId = decodeMerchantId(product.merchant_id)
          const seller = yield* findMerchant(env.DB, merchantId)
          const methods = yield* payableMethods(
            env.DB,
            { id: merchantId, country: seller?.country ?? null },
            currency,
            yield* chargeModeOf(env.DB, merchantId, checkout)
          )
          const pictures = yield* imageRowsOf(env.DB, decodeProductId(product.id))
          const images =
            pictures.length > 0
              ? pictures.map((row) => row.url)
              : product.image_url === null
                ? []
                : [product.image_url]
          const priced = yield* quote(
            env.DB,
            product,
            seller?.name ?? product.name,
            currency,
            rates,
            images,
            methods
          )
          return checkout === undefined ? priced : { ...priced, checkout: quotedCheckout(checkout) }
        })
      )
    )
    .handle("pay", ({ params, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const ids = yield* IdGenerator
          const request = yield* HttpServerRequest.HttpServerRequest
          const product = yield* findActiveProduct(env.DB, params.id)
          if (product === undefined) {
            return yield* Effect.fail(new ProductNotFound({ productId: params.id }))
          }
          const row = (yield* priceRowsOf(env.DB, decodeProductId(product.id))).find(
            (candidate) => candidate.id === payload.priceId
          )
          if (row === undefined || row.active !== 1) {
            return yield* Effect.fail(new PriceNotFound({ priceId: payload.priceId }))
          }
          const price = priceOf(
            row,
            currencyPricesOf(yield* currencyPriceRowsOf(env.DB, decodePriceId(row.id)))
          )
          const rates = yield* RatesService.pipe(
            Effect.flatMap((service) => service.snapshot()),
            Effect.catchTag("RatesUnavailable", () => Effect.succeed(undefined))
          )
          const displayed = displayAmount(price, payload.currency, rates)
          if (Result.isFailure(displayed)) {
            return yield* Effect.fail(displayed.failure)
          }
          const checkout =
            payload.checkoutId === undefined
              ? undefined
              : yield* openCheckout(env.DB, payload.checkoutId, product.id)
          const email = checkout?.email ?? payload.email?.trim()
          if (price.type === "recurring" && (email === undefined || email.length === 0)) {
            return yield* Effect.fail(
              new ValidationFailed({
                issues: [{ path: ["email"], message: "is needed to renew a subscription" }]
              })
            )
          }
          if (price.type === "recurring" && payload.consentToSaveCard !== true) {
            return yield* Effect.fail(
              new ValidationFailed({
                issues: [
                  {
                    path: ["consentToSaveCard"],
                    message: "must be accepted before a subscription can start"
                  }
                ]
              })
            )
          }
          const merchantId = decodeMerchantId(product.merchant_id)
          const keyMode = yield* chargeModeOf(env.DB, merchantId, checkout)
          const subscriptionId = price.type === "recurring" ? yield* ids.subscriptionId() : ""
          const selection = [
            product.id,
            price.id,
            payload.currency,
            email ?? "",
            payload.requestKey,
            ...(checkout === undefined ? [] : [checkout.id])
          ].join(":")
          const key = `public_${yield* requestHash(`page:${selection}`)}`
          const hash = yield* requestHash(`public_pay:${selection}`)
          const metadata = {
            product_id: product.id,
            price_id: price.id,
            price_type: price.type,
            amount_source: displayed.success.source,
            amount_currency: displayed.success.amount.currency,
            price_interval: price.interval ?? "",
            exchange_rate: displayed.success.rate ?? "",
            rate_as_of:
              displayed.success.rateAsOf === undefined
                ? ""
                : DateTime.formatIso(displayed.success.rateAsOf),
            subscriber_email: email ?? "",
            subscription_intent: price.type === "recurring" ? "pending" : "",
            subscription_id: subscriptionId,
            subscription_consent: payload.consentToSaveCard === true ? "true" : "",
            ...(checkout === undefined ? undefined : { user_id: checkout.user_id, checkout_id: checkout.id })
          }
          const body = JSON.stringify(
            Schema.encodeSync(PaymentCreateRequest)({
              amount: displayed.success.amount,
              description: product.name,
              metadata
            })
          )

          const replay = (row: CheckoutSessionRow): PublicCheckout => {
            const url = checkoutUrlOf(originOf(request), row.id)
            return {
              checkoutUrl: url,
              paymentId: decodePaymentId(row.payment_id),
              sessionId: decodeCheckoutSessionId(row.id)
            }
          }
          const stored = yield* findCheckoutSessionByKey(env.DB, merchantId, key)
          if (stored !== undefined) {
            return replay(stored)
          }

          const seen = yield* findIdempotency(env.DB, merchantId, key)
          if (seen !== undefined && seen.request_hash !== hash) {
            return yield* Effect.fail(new IdempotencyConflict({ key }))
          }
          const reserved =
            seen === undefined || seen.status_code === reservedStatusCode
              ? seen ?? (yield* claimIdempotency(env.DB, merchantId, key, hash))
              : seen
          if (reserved.request_hash !== hash) {
            return yield* Effect.fail(new IdempotencyConflict({ key }))
          }
          if (reserved.status_code === reservedStatusCode) {
            const result = yield* send(env, decodePaymentId(reserved.payment_id), {
              _tag: "create",
              paymentId: reserved.payment_id,
              merchantId,
              request: body,
              keyMode,
              idempotencyKey: key,
              requestHash: hash,
              now: yield* nowIso
            })
            yield* intentOf(result)
            yield* completeIdempotency(env.DB, merchantId, key, result.status, result.body)
          }

          const at = yield* nowIso
          const session: CheckoutSessionRow = {
            id: yield* ids.checkoutSessionId(),
            merchant_id: merchantId,
            payment_id: reserved.payment_id,
            key_mode: keyMode,
            idempotency_key: key,
            request_hash: hash,
            created_at: at,
            expires_at: expiresAtOf(at)
          }
          const inserted = yield* insertCheckoutSession(env.DB, session)
          if (inserted === "created") {
            return replay(session)
          }
          const existing = yield* findCheckoutSessionByKey(env.DB, merchantId, key)
          if (existing === undefined) {
            return yield* Effect.die(new Error(`checkout session ${key} is missing after a lost insert`))
          }
          return replay(existing)
        })
      )
    )
)
