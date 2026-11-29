import { Effect, Option, Predicate, Result } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentMerchant, ZepayApi } from "@zepay/api-spec"
import type {
  PriceCreateRequest,
  PublicQuote,
  PublicQuotePrice,
  ProductUpdateRequest
} from "@zepay/api-spec"
import {
  CurrencyNotOffered,
  IdGenerator,
  PriceNotFound,
  ProductNotFound,
  RatesUnavailable,
  ValidationFailed
} from "@zepay/domain"
import type { CurrencyCode, Price } from "@zepay/domain"
import type { DisplayedAmount, PriceDraft, RateSnapshot } from "@zepay/core"
import {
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
import { run } from "./payments.ts"
import {
  currencyPriceRowsOf,
  currencyPricesOf,
  decodeCurrency,
  decodePriceId,
  decodeProductId,
  findActiveProduct,
  findPrice,
  findProduct,
  insertPriceWithCurrencies,
  insertProduct,
  listProducts,
  priceOf,
  priceRowsOf,
  productOf,
  replaceCurrencyPrices,
  updatePrice,
  updateProduct
} from "../db/catalog.ts"
import type { CurrencyPriceWrite, PriceRow, ProductRow } from "../db/catalog.ts"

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
  const withInterval = price.interval === undefined ? base : { ...base, interval: price.interval }
  return displayed.rate === undefined || displayed.rateAsOf === undefined
    ? withInterval
    : { ...withInterval, rate: displayed.rate, rateAsOf: displayed.rateAsOf }
}

const publicProductOf = (product: ProductRow): PublicQuote["product"] => {
  const base = { id: decodeProductId(product.id), name: product.name }
  const withDescription =
    product.description === null ? base : { ...base, description: product.description }
  return product.image_url === null
    ? withDescription
    : { ...withDescription, imageUrl: product.image_url }
}

// Every active price in the shopper's currency, seller-set amounts first. A
// price that cannot offer the currency is left out; when none can, the quote
// says whether a currency price is missing or the rate is.
const quote = (
  db: D1Database,
  product: ProductRow,
  currency: CurrencyCode,
  rates: RateSnapshot | undefined
): Effect.Effect<PublicQuote, CurrencyNotOffered | RatesUnavailable> =>
  Effect.gen(function* () {
    const productId = decodeProductId(product.id)
    const rows = (yield* priceRowsOf(db, productId)).filter((row) => row.active === 1)
    const set: Array<PublicQuotePrice> = []
    const converted: Array<PublicQuotePrice> = []
    let ratesMissing = false
    for (const row of rows) {
      const price = priceOf(row, currencyPricesOf(yield* currencyPriceRowsOf(db, decodePriceId(row.id))))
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
    const base: PublicQuote = { product: publicProductOf(product), currency, prices: [first, ...rest] }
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
          return rows.length > limit && last !== undefined
            ? { data: visible.map(productOf), hasMore: true, nextCursor: last.id }
            : { data: visible.map(productOf), hasMore: false }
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
          return productOf(row)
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
  handlers.handle("quote", ({ params, query }) =>
    run(
      Effect.gen(function* () {
        const env = yield* Bindings
        const request = yield* HttpServerRequest.HttpServerRequest
        const product = yield* findActiveProduct(env.DB, params.id)
        if (product === undefined) {
          return yield* Effect.fail(new ProductNotFound({ productId: params.id }))
        }
        const currency = yield* displayCurrencyOf(request, query.currency)
        const rates = yield* RatesService.pipe(
          Effect.flatMap((service) => service.snapshot()),
          Effect.catchTag("RatesUnavailable", () => Effect.succeed(undefined))
        )
        return yield* quote(env.DB, product, currency, rates)
      })
    )
  )
)
