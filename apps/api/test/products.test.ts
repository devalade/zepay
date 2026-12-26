import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { DateTime, Effect, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { CheckoutSessionView, ProductView, PublicCheckout, PublicQuote } from "@zepay/api-spec"
import { Price, Product } from "@zepay/domain"
import type { Price as PriceBody, Product as ProductBody } from "@zepay/domain"
import { writeRates, ratesKey } from "../src/rates/store.ts"
import {
  addSimulator,
  authHeaders,
  cardPayment,
  expectErrorCode,
  get,
  merchantId,
  otherMerchantId,
  post,
  put,
  resetData,
  seed,
  seedMerchant
} from "./fixtures.ts"

const ProductPageBody = Schema.Struct({ data: Schema.Array(Product), hasMore: Schema.Boolean })
const PricePageBody = Schema.Struct({ data: Schema.Array(Price), hasMore: Schema.Boolean })

const decodeViews = Schema.decodeUnknownSync(Schema.Struct({ data: Schema.Array(ProductView) }))
const decodeView = Schema.decodeUnknownSync(ProductView)
const decodeProduct = Schema.decodeUnknownSync(Product)
const decodePrice = Schema.decodeUnknownSync(Price)
const decodeQuote = Schema.decodeUnknownSync(PublicQuote)
const decodeCheckout = Schema.decodeUnknownSync(PublicCheckout)
const decodeProductPage = Schema.decodeUnknownSync(ProductPageBody)
const decodePricePage = Schema.decodeUnknownSync(PricePageBody)

const createProduct = async (body: unknown, key?: string): Promise<ProductBody> => {
  const response = await post("/v1/products", body, key)
  expect(response.status).toBe(201)
  return decodeProduct(await response.json())
}

const createPrice = async (productId: string, body: unknown, key?: string): Promise<PriceBody> => {
  const response = await post(`/v1/products/${productId}/prices`, body, key)
  expect(response.status).toBe(201)
  return decodePrice(await response.json())
}

const quote = (productId: string, currency?: string) =>
  SELF.fetch(
    `https://api.zepay.test/v1/public/products/${productId}/quote${currency === undefined ? "" : `?currency=${currency}`}`
  )

const publicPay = (productId: string, body: unknown) =>
  SELF.fetch(`https://api.zepay.test/v1/public/products/${productId}/pay`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  })

const seedRates = async (): Promise<void> => {
  const at = DateTime.fromDateUnsafe(new Date())
  await Effect.runPromise(
    writeRates(env, {
      base: "USD",
      asOf: at,
      quotes: [
        { currency: "USD", perUsd: "1" },
        { currency: "NGN", perUsd: "1600" },
        { currency: "KES", perUsd: "129" }
      ]
    })
  )
}

beforeEach(async () => {
  await resetData()
  await env.CACHE.delete(ratesKey)
  await seed()
  await seedMerchant(otherMerchantId, "sk_test_other_merchant_key_000000000000000000")
})

describe("products", () => {
  it("creates, reads, lists, updates and deactivates a product", async () => {
    const created = await createProduct({
      name: "Ledger",
      description: "A double-entry ledger",
      imageUrl: "https://example.test/ledger.png"
    })
    expect(created.name).toBe("Ledger")
    expect(created.active).toBe(true)
    expect(created.merchantId).toBe(merchantId)

    const fetched = decodeProduct(await (await get(`/v1/products/${created.id}`)).json())
    expect(fetched).toEqual(created)

    const updated = decodeProduct(
      await (
        await SELF.fetch(`https://api.zepay.test/v1/products/${created.id}`, {
          method: "PATCH",
          headers: authHeaders(),
          body: JSON.stringify({ name: "Ledger Pro", description: null })
        })
      ).json()
    )
    expect(updated.name).toBe("Ledger Pro")
    expect(updated.description).toBeUndefined()

    const list = decodeProductPage(await (await get("/v1/products")).json())
    expect(list.data.map((entry) => entry.id)).toEqual([created.id])

    const removed = decodeProduct(
      await (
        await SELF.fetch(`https://api.zepay.test/v1/products/${created.id}`, {
          method: "DELETE",
          headers: authHeaders()
        })
      ).json()
    )
    expect(removed.active).toBe(false)
  })

  it("refuses an empty name and another merchant's product", async () => {
    await expectErrorCode(await post("/v1/products", { name: "   " }), 422, "validation_failed")

    const created = await createProduct({ name: "Ledger" })
    await expectErrorCode(
      await get(`/v1/products/${created.id}`, "sk_test_other_merchant_key_000000000000000000"),
      404,
      "product_not_found"
    )
  })
})

describe("prices", () => {
  it("keeps one currency price per currency and the first one as main", async () => {
    const product = await createProduct({ name: "Ledger" })
    const price = await createPrice(product.id, {
      type: "recurring",
      interval: "month",
      currencyPrices: [
        { currency: "NGN", amount: "8000000" },
        { currency: "USD", amount: "5000" }
      ]
    })

    expect(price.interval).toBe("month")
    expect(price.mainCurrency).toBe("NGN")
    expect(price.convertOtherCurrencies).toBe(true)
    expect(price.currencyPrices.map((entry) => [entry.amount.currency, entry.amount.amount])).toEqual([
      ["NGN", 8_000_000n],
      ["USD", 5000n]
    ])

    const listed = decodePricePage(await (await get(`/v1/products/${product.id}/prices`)).json())
    expect(listed.data.map((entry) => entry.id)).toEqual([price.id])
  })

  it("refuses an interval on a one-time price and a duplicate currency", async () => {
    const product = await createProduct({ name: "Ledger" })
    await expectErrorCode(
      await post(`/v1/products/${product.id}/prices`, {
        type: "one_time",
        interval: "month",
        currencyPrices: [{ currency: "NGN", amount: "1000" }]
      }),
      422,
      "validation_failed"
    )
    await expectErrorCode(
      await post(`/v1/products/${product.id}/prices`, {
        type: "one_time",
        currencyPrices: [
          { currency: "NGN", amount: "1000" },
          { currency: "NGN", amount: "2000" }
        ]
      }),
      422,
      "validation_failed"
    )
  })

  it("replaces the currency set and moves the main currency only when it is gone", async () => {
    const product = await createProduct({ name: "Ledger" })
    const price = await createPrice(product.id, {
      type: "one_time",
      currencyPrices: [
        { currency: "NGN", amount: "80000" },
        { currency: "USD", amount: "500" }
      ]
    })

    const kept = decodePrice(
      await (
        await put(`/v1/prices/${price.id}/currency_prices`, {
          currencyPrices: [
            { currency: "USD", amount: "600" },
            { currency: "NGN", amount: "90000" }
          ]
        })
      ).json()
    )
    expect(kept.mainCurrency).toBe("NGN")
    expect(kept.currencyPrices).toHaveLength(2)

    const moved = decodePrice(
      await (
        await put(`/v1/prices/${price.id}/currency_prices`, {
          currencyPrices: [{ currency: "KES", amount: "150000" }]
        })
      ).json()
    )
    expect(moved.mainCurrency).toBe("KES")
    expect(moved.currencyPrices.map((entry) => entry.amount.currency)).toEqual(["KES"])
  })

  it("turns conversion and the price off", async () => {
    const product = await createProduct({ name: "Ledger" })
    const price = await createPrice(product.id, {
      type: "one_time",
      currencyPrices: [{ currency: "NGN", amount: "80000" }]
    })

    const off = decodePrice(
      await (
        await SELF.fetch(`https://api.zepay.test/v1/prices/${price.id}`, {
          method: "PATCH",
          headers: authHeaders(),
          body: JSON.stringify({ convertOtherCurrencies: false, active: false })
        })
      ).json()
    )
    expect(off.convertOtherCurrencies).toBe(false)
    expect(off.active).toBe(false)
  })
})

describe("the public quote", () => {
  it("lists a seller-set amount before a converted one, with the rate and its time", async () => {
    await seedRates()
    const product = await createProduct({ name: "Ledger" })
    const converted = await createPrice(product.id, {
      type: "one_time",
      currencyPrices: [{ currency: "NGN", amount: "80000" }]
    })
    const usd = await createPrice(product.id, {
      type: "one_time",
      currencyPrices: [{ currency: "USD", amount: "500" }]
    })

    const body = decodeQuote(await (await quote(product.id, "USD")).json())
    expect(body.currency).toBe("USD")
    expect(body.prices.map((entry) => entry.id)).toEqual([usd.id, converted.id])
    expect(body.prices[0]?.source).toBe("set")
    expect(body.prices[0]?.amount).toEqual({ currency: "USD", amount: 500n })
    expect(body.prices[1]?.source).toBe("converted")
    expect(body.prices[1]?.amount).toEqual({ currency: "USD", amount: 99n })
    expect(body.prices[1]?.rate).toBe("0.000625")
    expect(body.prices[1]?.rateAsOf).toBeDefined()
    expect(body.ratesAsOf).toBeDefined()
  })

  it("accepts a currency in any case and defaults to USD without an override", async () => {
    await seedRates()
    const product = await createProduct({ name: "Ledger" })
    await createPrice(product.id, {
      type: "one_time",
      currencyPrices: [{ currency: "NGN", amount: "80000" }]
    })

    const naira = decodeQuote(await (await quote(product.id, "ngn")).json())
    expect(naira.currency).toBe("NGN")
    expect(naira.prices[0]?.source).toBe("set")

    const fallback = decodeQuote(await (await quote(product.id)).json())
    expect(fallback.currency).toBe("USD")
  })

  it("refuses an unknown currency", async () => {
    const product = await createProduct({ name: "Ledger" })
    await createPrice(product.id, {
      type: "one_time",
      currencyPrices: [{ currency: "NGN", amount: "80000" }]
    })
    await expectErrorCode(await quote(product.id, "ABC"), 422, "validation_failed")
  })

  it("says a currency is not offered when conversion is off and no price sets it", async () => {
    const product = await createProduct({ name: "Ledger" })
    await createPrice(product.id, {
      type: "one_time",
      convertOtherCurrencies: false,
      currencyPrices: [{ currency: "KES", amount: "150000" }]
    })
    await expectErrorCode(await quote(product.id, "JPY"), 422, "currency_not_offered")
  })

  it("says rates are unavailable when the live snapshot has no rate for the currency", async () => {
    await Effect.runPromise(
      writeRates(env, {
        base: "USD",
        asOf: DateTime.fromDateUnsafe(new Date()),
        quotes: [
          { currency: "USD", perUsd: "1" },
          { currency: "NGN", perUsd: "1600" }
        ]
      })
    )
    const product = await createProduct({ name: "Ledger" })
    await createPrice(product.id, {
      type: "one_time",
      currencyPrices: [{ currency: "NGN", amount: "80000" }]
    })
    await expectErrorCode(await quote(product.id, "KES"), 503, "rates_unavailable")
  })

  it("does not quote an inactive product", async () => {
    const product = await createProduct({ name: "Ledger", active: false })
    await expectErrorCode(await quote(product.id), 404, "product_not_found")
  })
})

describe("the payment page", () => {
  it("shows a shopper in Nigeria the naira price the seller set", async () => {
    const product = await createProduct({ name: "Ledger" })
    await createPrice(product.id, {
      type: "one_time",
      currencyPrices: [{ currency: "NGN", amount: "8000000" }]
    })

    const response = await SELF.fetch(
      `https://api.zepay.test/v1/public/products/${product.id}/quote`,
      { cf: { country: "NG" } }
    )
    const body = decodeQuote(await response.json())
    expect(body.currency).toBe("NGN")
    expect(body.prices[0]?.amount).toEqual({ currency: "NGN", amount: 8_000_000n })
  })

  it("lists set currencies before converted ones", async () => {
    await seedRates()
    const product = await createProduct({ name: "Ledger" })
    await createPrice(product.id, {
      type: "one_time",
      currencyPrices: [
        { currency: "NGN", amount: "8000000" },
        { currency: "GHS", amount: "12000" }
      ]
    })

    const body = decodeQuote(await (await quote(product.id, "USD")).json())
    const set = body.currencies.filter((entry) => entry.source === "set")
    expect(set.map((entry) => entry.currency).sort()).toEqual(["GHS", "NGN"])
    expect(body.currencies.slice(0, 2).every((entry) => entry.source === "set")).toBe(true)
    expect(body.currencies.find((entry) => entry.currency === "USD")?.source).toBe("converted")
  })

  it("charges the amount the quote showed, with a currency price winning over a rate", async () => {
    await seedRates()
    const product = await createProduct({ name: "Ledger" })
    const price = await createPrice(product.id, {
      type: "one_time",
      currencyPrices: [
        { currency: "NGN", amount: "8000000" },
        { currency: "USD", amount: "4321" }
      ]
    })

    const quoted = decodeQuote(await (await quote(product.id, "USD")).json())
    const checkout = decodeCheckout(
      await (
        await publicPay(product.id, {
          priceId: price.id,
          currency: "USD",
          requestKey: "test-page-request-key"
        })
      ).json()
    )

    const sessionId = new URL(checkout.checkoutUrl, "https://api.zepay.test").searchParams.get("session")
    expect(sessionId).not.toBeNull()
    const view = await SELF.fetch(
      `https://api.zepay.test/v1/public/checkout_sessions/${sessionId ?? ""}`
    )
    expect(view.status).toBe(200)
    const body = Schema.decodeUnknownSync(
      Schema.Struct({ payment: Schema.Struct({ amount: Schema.Any }) })
    )(await view.json())
    const amount = Schema.decodeUnknownSync(
      Schema.Struct({ currency: Schema.String, amount: Schema.BigIntFromString })
    )(body.payment.amount)
    expect(amount).toEqual({
      currency: quoted.prices[0]?.amount.currency,
      amount: quoted.prices[0]?.amount.amount
    })
    expect(amount).toEqual({ currency: "USD", amount: 4321n })
  })

  it("asks for an email on a recurring price and refuses an archived product", async () => {
    const product = await createProduct({ name: "Ledger" })
    const monthly = await createPrice(product.id, {
      type: "recurring",
      interval: "month",
      currencyPrices: [{ currency: "NGN", amount: "8000000" }]
    })

    await expectErrorCode(
      await publicPay(product.id, {
        priceId: monthly.id,
        currency: "NGN",
        requestKey: "test-page-request-key"
      }),
      422,
      "validation_failed"
    )

    const archived = await createProduct({ name: "Old ledger", active: false })
    await createPrice(archived.id, {
      type: "one_time",
      currencyPrices: [{ currency: "NGN", amount: "8000000" }]
    })
    await expectErrorCode(
      await publicPay(archived.id, {
        priceId: monthly.id,
        currency: "NGN",
        requestKey: "test-page-request-key"
      }),
      404,
      "product_not_found"
    )
  })

  it("shows the seller, the product and the converted-from amount on the checkout", async () => {
    await seedRates()
    const product = await createProduct({
      name: "Ledger",
      imageUrl: "https://example.test/ledger.png"
    })
    const price = await createPrice(product.id, {
      type: "one_time",
      currencyPrices: [{ currency: "NGN", amount: "8000000" }]
    })

    const quoted = decodeQuote(await (await quote(product.id, "USD")).json())
    expect(quoted.sellerName).toBe("Merchant 5FAV")

    const checkout = decodeCheckout(
      await (
        await publicPay(product.id, {
          priceId: price.id,
          currency: "USD",
          requestKey: "summary-page-request-key"
        })
      ).json()
    )
    const sessionId = new URL(checkout.checkoutUrl, "https://api.zepay.test").searchParams.get("session")
    const view = await SELF.fetch(
      `https://api.zepay.test/v1/public/checkout_sessions/${sessionId ?? ""}`
    )
    expect(view.status).toBe(200)
    const body = Schema.decodeUnknownSync(CheckoutSessionView)(await view.json())
    expect(body.summary.sellerName).toBe("Merchant 5FAV")
    expect(body.summary.productName).toBe("Ledger")
    expect(body.summary.imageUrl).toBe("https://example.test/ledger.png")
    expect(body.summary.convertedFrom).toEqual({ currency: "NGN", amount: 8_000_000n })
    expect(body.summary.interval).toBeUndefined()
    expect(body.summary.manageUrl).toBeUndefined()
  })

  it("replays one payment for one page request key", async () => {
    const product = await createProduct({ name: "Ledger" })
    const price = await createPrice(product.id, {
      type: "one_time",
      currencyPrices: [{ currency: "NGN", amount: "8000000" }]
    })
    const request = {
      priceId: price.id,
      currency: "NGN",
      requestKey: "test-page-request-key"
    }

    const first = decodeCheckout(await (await publicPay(product.id, request)).json())
    const second = decodeCheckout(await (await publicPay(product.id, request)).json())
    expect(second).toEqual(first)
  })
})

const sell = async (amount: string, priceId: string, captureMode: "automatic" | "manual" = "automatic") => {
  const response = await post("/v1/payments", { ...cardPayment(amount), captureMode, metadata: { price_id: priceId } })
  expect(response.status).toBe(201)
}

describe("a product in the list", () => {
  it("carries its active prices and only the money taken for it", async () => {
    const mine = await createProduct({ name: "Ledger", imageUrl: "https://example.test/stored.png" })
    await createProduct({ name: "Unsold" })
    const monthly = await createPrice(mine.id, {
      type: "one_time",
      currencyPrices: [{ currency: "NGN", amount: "5000" }]
    })
    const retired = await createPrice(mine.id, {
      type: "one_time",
      currencyPrices: [{ currency: "NGN", amount: "900" }]
    })
    await env.DB.prepare("UPDATE prices SET active = 0 WHERE id = ?").bind(retired.id).run()
    await env.DB.prepare("UPDATE product_images SET url = ? WHERE product_id = ?")
      .bind("https://example.test/gallery.png", mine.id)
      .run()

    await addSimulator()
    await sell("5000", monthly.id)
    await sell("900", retired.id)
    // Held, so no money yet.
    await sell("700", monthly.id, "manual")
    // Another merchant naming this price gives this product nothing.
    const otherKey = "sk_test_other_merchant_key_000000000000000000"
    await post("/v1/connector_accounts", { connector: "simulator", credentials: {} }, otherKey)
    expect(
      (await post("/v1/payments", { ...cardPayment("8000"), metadata: { price_id: monthly.id } }, otherKey)).status
    ).toBe(201)

    const listed = decodeViews(await (await get("/v1/products")).json()).data
    const view = listed.find((product) => product.id === mine.id)
    expect(view?.imageUrl).toBe("https://example.test/gallery.png")
    expect(view?.prices.map((price) => price.id)).toEqual([monthly.id])
    expect(view?.prices[0]?.currencyPrices.map((entry) => entry.amount)).toEqual([{ currency: "NGN", amount: 5000n }])
    expect(view?.sales).toEqual({ payments: 2, volume: [{ currency: "NGN", amount: 5900n }] })
    expect(listed.find((product) => product.name === "Unsold")?.sales).toEqual({ payments: 0, volume: [] })
    expect(decodeView(await (await get(`/v1/products/${mine.id}`)).json())).toEqual(view)
    expect(decodeViews(await (await get("/v1/products", otherKey)).json()).data).toEqual([])
  })
})
