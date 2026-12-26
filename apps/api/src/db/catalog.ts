import type { ApiKeyMode } from "@zepay/api-spec"
import { Effect, Schema } from "effect"
import {
  CurrencyCode,
  MerchantId,
  PaymentId,
  PriceId,
  PriceInterval,
  PriceType,
  ProductId,
  Timestamp,
  makeMoney
} from "@zepay/domain"
import type { CurrencyPrice, PaymentIntent, Price, Product } from "@zepay/domain"
import type { CurrencyPriceDraft } from "@zepay/core"
import { all, first, run, statement } from "./d1.ts"
import { takenByPayment } from "./payments.ts"

export interface ProductRow {
  readonly id: string
  readonly merchant_id: string
  readonly mode: ApiKeyMode
  readonly key: string | null
  readonly name: string
  readonly description: string | null
  readonly image_url: string | null
  readonly active: number
  readonly created_at: string
  readonly updated_at: string
}

export interface PriceRow {
  readonly id: string
  readonly product_id: string
  readonly key: string | null
  readonly type: string
  readonly interval: string | null
  readonly main_currency: string
  readonly convert_other_currencies: number
  readonly active: number
  readonly created_at: string
  readonly updated_at: string
}

export interface CurrencyPriceRow {
  readonly price_id: string
  readonly currency: string
  readonly amount_minor: string
  readonly created_at: string
}

export type CurrencyPriceWrite = CurrencyPriceDraft

export interface ProductImageRow {
  readonly product_id: string
  readonly position: number
  readonly url: string
  readonly created_at: string
}

/** Throws only on a value this module itself wrote, so decoding is a defect. */
export const decodeProductId = Schema.decodeUnknownSync(ProductId)
export const decodePaymentId = Schema.decodeUnknownSync(PaymentId)
export const decodePriceId = Schema.decodeUnknownSync(PriceId)
export const decodeCurrency = Schema.decodeUnknownSync(CurrencyCode)
const decodeTimestamp = Schema.decodeUnknownSync(Timestamp)
const decodePriceType = Schema.decodeUnknownSync(PriceType)
const decodeInterval = Schema.decodeUnknownSync(PriceInterval)
export const decodeMerchantId = Schema.decodeUnknownSync(MerchantId)

export const productOf = (row: ProductRow): Product => {
  const base = {
    id: decodeProductId(row.id),
    merchantId: decodeMerchantId(row.merchant_id),
    ...(row.key === null ? undefined : { key: row.key }),
    name: row.name,
    active: row.active === 1,
    createdAt: decodeTimestamp(row.created_at),
    updatedAt: decodeTimestamp(row.updated_at)
  }
  const withDescription = row.description === null ? base : { ...base, description: row.description }
  return row.image_url === null ? withDescription : { ...withDescription, imageUrl: row.image_url }
}

export const currencyPricesOf = (
  rows: ReadonlyArray<CurrencyPriceRow>
): ReadonlyArray<CurrencyPrice> =>
  rows.map((row) => ({
    priceId: decodePriceId(row.price_id),
    amount: makeMoney(BigInt(row.amount_minor), decodeCurrency(row.currency))
  }))

export const priceOf = (row: PriceRow, currencyPrices: ReadonlyArray<CurrencyPrice>): Price => {
  const base = {
    id: decodePriceId(row.id),
    productId: decodeProductId(row.product_id),
    ...(row.key === null ? undefined : { key: row.key }),
    type: decodePriceType(row.type),
    mainCurrency: decodeCurrency(row.main_currency),
    convertOtherCurrencies: row.convert_other_currencies === 1,
    active: row.active === 1,
    currencyPrices,
    createdAt: decodeTimestamp(row.created_at),
    updatedAt: decodeTimestamp(row.updated_at)
  }
  return row.interval === null ? base : { ...base, interval: decodeInterval(row.interval) }
}

export const findProduct = (
  db: D1Database,
  merchantId: MerchantId,
  id: ProductId
): Effect.Effect<ProductRow | undefined> =>
  first<ProductRow>("products.byId", () =>
    statement(db, "SELECT * FROM products WHERE id = ? AND merchant_id = ?", id, merchantId).all<
      ProductRow
    >()
  )

export const findProductByKey = (
  db: D1Database,
  merchantId: MerchantId,
  mode: ApiKeyMode,
  key: string
): Effect.Effect<ProductRow | undefined> =>
  first<ProductRow>("products.byKey", () =>
    statement(
      db,
      "SELECT * FROM products WHERE merchant_id = ? AND mode = ? AND key = ?",
      merchantId,
      mode,
      key
    ).all<ProductRow>()
  )

export const findActiveProduct = (db: D1Database, id: ProductId): Effect.Effect<ProductRow | undefined> =>
  first<ProductRow>("products.publicById", () =>
    statement(db, "SELECT * FROM products WHERE id = ? AND active = 1", id).all<ProductRow>()
  )

// The cover rule of `withCovers`, for a query that joins `products` as `alias`.
export const coverColumn = (alias: string): string =>
  `COALESCE((SELECT url FROM product_images WHERE product_id = ${alias}.id ORDER BY position ASC LIMIT 1), ${alias}.image_url)`

export const listProducts = (
  db: D1Database,
  merchantId: MerchantId,
  mode: ApiKeyMode,
  limit: number,
  cursor: string | undefined
): Effect.Effect<ReadonlyArray<ProductRow>> =>
  all<ProductRow>("products.list", () =>
    (cursor === undefined
      ? statement(
          db,
          "SELECT * FROM products WHERE merchant_id = ? AND mode = ? ORDER BY id DESC LIMIT ?",
          merchantId,
          mode,
          limit
        )
      : statement(
          db,
          "SELECT * FROM products WHERE merchant_id = ? AND mode = ? AND id < ? ORDER BY id DESC LIMIT ?",
          merchantId,
          mode,
          cursor,
          limit
        )
    ).all<ProductRow>()
  )

export const insertProduct = (db: D1Database, row: ProductRow): Effect.Effect<void> =>
  run("products.insert", () =>
    statement(
      db,
      "INSERT INTO products (id, merchant_id, mode, key, name, description, image_url, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      row.id,
      row.merchant_id,
      row.mode,
      row.key,
      row.name,
      row.description,
      row.image_url,
      row.active,
      row.created_at,
      row.updated_at
    ).run()
  )

export const updateProduct = (db: D1Database, row: ProductRow): Effect.Effect<void> =>
  run("products.update", () =>
    statement(
      db,
      "UPDATE products SET key = ?, name = ?, description = ?, image_url = ?, active = ?, updated_at = ? WHERE id = ?",
      row.key,
      row.name,
      row.description,
      row.image_url,
      row.active,
      row.updated_at,
      row.id
    ).run()
  )

export const imageRowsOf = (
  db: D1Database,
  productId: ProductId
): Effect.Effect<ReadonlyArray<ProductImageRow>> =>
  all<ProductImageRow>("product_images.byProduct", () =>
    statement(
      db,
      "SELECT * FROM product_images WHERE product_id = ? ORDER BY position ASC",
      productId
    ).all<ProductImageRow>()
  )

/**
 * The whole set in one batch, cover first: a reader never sees a half-ordered
 * gallery, and `products.image_url` stays the cover the payment page shows.
 */
export const replaceProductImages = (
  db: D1Database,
  productId: ProductId,
  urls: ReadonlyArray<string>,
  at: string
): Effect.Effect<void> =>
  run("product_images.replace", () =>
    db.batch([
      statement(db, "DELETE FROM product_images WHERE product_id = ?", productId),
      ...urls.map((url, position) =>
        statement(
          db,
          "INSERT INTO product_images (product_id, position, url, created_at) VALUES (?, ?, ?, ?)",
          productId,
          position,
          url,
          at
        )
      ),
      statement(
        db,
        "UPDATE products SET image_url = ?, updated_at = ? WHERE id = ?",
        urls[0] ?? null,
        at,
        productId
      )
    ])
  )

export const findPrice = (
  db: D1Database,
  merchantId: MerchantId,
  id: PriceId
): Effect.Effect<(PriceRow & { readonly mode: ApiKeyMode }) | undefined> =>
  first<PriceRow & { readonly mode: ApiKeyMode }>("prices.byId", () =>
    statement(
      db,
      `SELECT prices.*, products.mode FROM prices
       JOIN products ON products.id = prices.product_id
       WHERE prices.id = ? AND products.merchant_id = ?`,
      id,
      merchantId
    ).all<PriceRow & { readonly mode: ApiKeyMode }>()
  )

export const priceRowsOf = (db: D1Database, productId: ProductId): Effect.Effect<ReadonlyArray<PriceRow>> =>
  all<PriceRow>("prices.byProduct", () =>
    statement(db, "SELECT * FROM prices WHERE product_id = ? ORDER BY id ASC", productId).all<PriceRow>()
  )

export const currencyPriceRowsOf = (
  db: D1Database,
  priceId: PriceId
): Effect.Effect<ReadonlyArray<CurrencyPriceRow>> =>
  all<CurrencyPriceRow>("currency_prices.byPrice", () =>
    statement(
      db,
      "SELECT * FROM currency_prices WHERE price_id = ? ORDER BY created_at ASC, currency ASC",
      priceId
    ).all<CurrencyPriceRow>()
  )

/**
 * The price and its currency prices land in one batch, never one without the
 * other. The active price that held its key is turned off in the same batch, so
 * the product is never without that price.
 */
export const insertPriceWithCurrencies = (
  db: D1Database,
  row: PriceRow,
  currencies: ReadonlyArray<CurrencyPriceWrite>
): Effect.Effect<void> =>
  run("prices.insertWithCurrencies", () =>
    db.batch([
      statement(
        db,
        "UPDATE prices SET active = 0, updated_at = ? WHERE product_id = ? AND key = ? AND active = 1",
        row.created_at,
        row.product_id,
        row.key
      ),
      statement(
        db,
        `INSERT INTO prices (id, product_id, key, type, interval, main_currency, convert_other_currencies, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        row.id,
        row.product_id,
        row.key,
        row.type,
        row.interval,
        row.main_currency,
        row.convert_other_currencies,
        row.active,
        row.created_at,
        row.updated_at
      ),
      ...currencies.map((entry) =>
        statement(
          db,
          "INSERT INTO currency_prices (price_id, currency, amount_minor, created_at) VALUES (?, ?, ?, ?)",
          row.id,
          entry.currency,
          entry.amountMinor.toString(),
          row.created_at
        )
      )
    ])
  )

export const updatePrice = (db: D1Database, row: PriceRow): Effect.Effect<void> =>
  run("prices.update", () =>
    statement(
      db,
      "UPDATE prices SET key = ?, main_currency = ?, convert_other_currencies = ?, active = ?, updated_at = ? WHERE id = ?",
      row.key,
      row.main_currency,
      row.convert_other_currencies,
      row.active,
      row.updated_at,
      row.id
    ).run()
  )

/** Replaces the whole set in one batch, so a reader never sees a half-edit. */
export const replaceCurrencyPrices = (
  db: D1Database,
  priceId: PriceId,
  rows: ReadonlyArray<CurrencyPriceWrite>,
  at: string
): Effect.Effect<void> =>
  run("currency_prices.replace", () =>
    db.batch([
      statement(db, "DELETE FROM currency_prices WHERE price_id = ?", priceId),
      ...rows.map((row) =>
        statement(
          db,
          "INSERT INTO currency_prices (price_id, currency, amount_minor, created_at) VALUES (?, ?, ?, ?)",
          priceId,
          row.currency,
          row.amountMinor.toString(),
          at
        )
      )
    ])
  )

// The lists below take their ids as one JSON parameter: D1 binds at most 100,
// and a page holds up to 100 products.

export interface CoverRow {
  readonly product_id: string
  readonly url: string
}

/** The first gallery picture of each product that has a gallery. */
export const coverRowsOf = (
  db: D1Database,
  productIds: ReadonlyArray<string>
): Effect.Effect<ReadonlyArray<CoverRow>> =>
  all<CoverRow>("product_images.covers", () =>
    statement(
      db,
      `SELECT product_id, url FROM product_images i
       WHERE product_id IN (SELECT value FROM json_each(?))
         AND position = (SELECT MIN(position) FROM product_images WHERE product_id = i.product_id)`,
      JSON.stringify(productIds)
    ).all<CoverRow>()
  )

export const activePriceRowsOfProducts = (
  db: D1Database,
  productIds: ReadonlyArray<string>
): Effect.Effect<ReadonlyArray<PriceRow>> =>
  all<PriceRow>("prices.byProducts", () =>
    statement(
      db,
      "SELECT * FROM prices WHERE product_id IN (SELECT value FROM json_each(?)) AND active = 1 ORDER BY id ASC",
      JSON.stringify(productIds)
    ).all<PriceRow>()
  )

export const activeCurrencyPriceRowsOfProducts = (
  db: D1Database,
  productIds: ReadonlyArray<string>
): Effect.Effect<ReadonlyArray<CurrencyPriceRow>> =>
  all<CurrencyPriceRow>("currency_prices.byProducts", () =>
    statement(
      db,
      `SELECT c.* FROM currency_prices c
       JOIN prices p ON p.id = c.price_id
       WHERE p.product_id IN (SELECT value FROM json_each(?)) AND p.active = 1
       ORDER BY c.created_at ASC, c.currency ASC`,
      JSON.stringify(productIds)
    ).all<CurrencyPriceRow>()
  )

export interface SalesRow {
  readonly product_id: string
  readonly currency: string
  readonly payments: number
  readonly volume_minor: string
}

/**
 * A payment belongs to the product its price is of. A card renewal names only
 * its subscription, which names the product.
 */
export const salesRowsOf = (
  db: D1Database,
  merchantId: MerchantId,
  productIds: ReadonlyArray<string>
): Effect.Effect<ReadonlyArray<SalesRow>> =>
  all<SalesRow>("products.sales", () =>
    statement(
      db,
      `WITH ${takenByPayment},
       sold AS (
         SELECT COALESCE(pr.product_id, s.product_id) AS product_id, p.currency AS currency, t.minor AS minor
         FROM taken t
         JOIN payments p ON p.id = t.intent_id AND p.merchant_id = ?
         LEFT JOIN prices pr ON pr.id = json_extract(p.intent_json, '$.metadata.price_id')
         LEFT JOIN subscriptions s
           ON s.id = json_extract(p.intent_json, '$.metadata.subscription_id') AND s.merchant_id = p.merchant_id
       )
       SELECT product_id, currency, COUNT(*) AS payments, CAST(SUM(minor) AS TEXT) AS volume_minor
       FROM sold
       WHERE product_id IN (SELECT value FROM json_each(?))
       GROUP BY product_id, currency
       ORDER BY payments DESC, currency ASC`,
      merchantId,
      merchantId,
      JSON.stringify(productIds)
    ).all<SalesRow>()
  )

/** The merchant's product a payment names, by its price or else by its subscription. */
export const productNameOfPayment = (
  db: D1Database,
  intent: PaymentIntent,
  subscriptionProductId: string | undefined
): Effect.Effect<string | undefined> =>
  Effect.map(
    first<{ readonly name: string }>("products.nameOfPayment", () =>
      statement(
        db,
        `SELECT name FROM products
         WHERE merchant_id = ? AND id = COALESCE((SELECT product_id FROM prices WHERE id = ?), ?)`,
        intent.merchantId,
        intent.metadata["price_id"] ?? null,
        subscriptionProductId ?? null
      ).all<{ readonly name: string }>()
    ),
    (row) => row?.name
  )
