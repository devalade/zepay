import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import {
  CheckoutSessionView,
  PublicCheckout,
  PublicQuote,
  SubscriptionPage,
  TokenCreateResponse
} from "@zepay/api-spec"
import { PaymentIntent, Price, Product } from "@zepay/domain"
import type { Price as PriceBody, Product as ProductBody } from "@zepay/domain"
import { paymentStartLimit } from "../src/http/limits.ts"
import { addSimulator, post, resetData, seed } from "./fixtures.ts"

const decodeProduct = Schema.decodeUnknownSync(Product)
const decodePrice = Schema.decodeUnknownSync(Price)
const decodeQuote = Schema.decodeUnknownSync(PublicQuote)
const decodeCheckout = Schema.decodeUnknownSync(PublicCheckout)
const decodeView = Schema.decodeUnknownSync(CheckoutSessionView)
const decodeToken = Schema.decodeUnknownSync(TokenCreateResponse)
const decodeIntent = Schema.decodeUnknownSync(PaymentIntent)
const decodeSubscriptions = Schema.decodeUnknownSync(SubscriptionPage)

const origin = "https://api.zepay.test"

const pngBytes = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82
])

const uploadPicture = (productId: string, name: string): Promise<Response> => {
  const form = new FormData()
  form.set("file", new File([pngBytes], name, { type: "image/png" }))
  return SELF.fetch(`${origin}/v1/products/${productId}/images`, {
    method: "POST",
    headers: { authorization: `Bearer sk_test_0123456789abcdef0123456789abcdef0123456789abcdef` },
    body: form
  })
}

const createProduct = async (name: string): Promise<ProductBody> => {
  const response = await post("/v1/products", { name })
  expect(response.status).toBe(201)
  return decodeProduct(await response.json())
}

const createMonthlyPrice = async (productId: string): Promise<PriceBody> => {
  const response = await post(`/v1/products/${productId}/prices`, {
    type: "recurring",
    interval: "month",
    currencyPrices: [{ currency: "NGN", amount: "800000" }]
  })
  expect(response.status).toBe(201)
  return decodePrice(await response.json())
}

const open = (path: string): Promise<Response> => SELF.fetch(`${origin}${path}`)

const sessionPath = (id: string, suffix = ""): string => `/v1/public/checkout_sessions/${id}${suffix}`

const startFromPaymentPage = async (product: ProductBody, price: PriceBody): Promise<PublicCheckout> => {
  const response = await SELF.fetch(`${origin}/v1/public/products/${product.id}/pay`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      priceId: price.id,
      currency: "NGN",
      email: "shopper@example.test",
      consentToSaveCard: true,
      requestKey: "public-checkout-end-to-end"
    })
  })
  expect(response.status).toBe(201)
  return decodeCheckout(await response.json())
}

beforeEach(async () => {
  await resetData()
  await seed()
  await addSimulator()
})

describe("starting payments from a payment page", () => {
  it("stops one address after its limit, and nobody else", async () => {
    const product = await createProduct("Ledger for small shops")
    const price = await createMonthlyPrice(product.id)
    const start = (address: string, requestKey: string) =>
      SELF.fetch(`${origin}/v1/public/products/${product.id}/pay`, {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": address },
        body: JSON.stringify({ priceId: price.id, currency: "NGN", email: "shopper@example.test", consentToSaveCard: true, requestKey })
      })
    expect((await start("203.0.113.7", "first-payment-of-this-address")).status).toBe(201)
    await env.DB.prepare("UPDATE auth_rate_limits SET count = ? WHERE bucket LIKE 'pay:%'").bind(paymentStartLimit).run()

    expect((await start("203.0.113.7", "one-payment-too-many-here")).status).toBe(429)
    expect((await start("203.0.113.7", "first-payment-of-this-address")).status).toBe(201)
    expect((await start("203.0.113.8", "somebody-else-entirely-here")).status).toBe(201)
  })
})

describe("the hosted checkout's public surface", () => {
  it("pays a recurring price end to end from the payment page", async () => {
    const product = await createProduct("Ledger for small shops")
    const price = await createMonthlyPrice(product.id)

    const quote = decodeQuote(
      await (await open(`/v1/public/products/${product.id}/quote?currency=NGN`)).json()
    )
    expect(quote.product.id).toBe(product.id)
    expect(quote.prices[0]?.id).toBe(price.id)

    const started = await startFromPaymentPage(product, price)
    const sessionId = new URL(started.checkoutUrl, origin).searchParams.get("session")
    expect(sessionId).not.toBeNull()

    const loaded = decodeView(await (await open(sessionPath(sessionId ?? ""))).json())
    expect(loaded.session.id).toBe(sessionId)
    expect(loaded.session.paymentId).toBe(started.paymentId)
    expect(loaded.payment.state).toBe("requires_payment_method")
    expect(loaded.payment.amount).toEqual({ currency: "NGN", amount: 800_000n })

    const tokenized = await SELF.fetch(`${origin}${sessionPath(sessionId ?? "", "/card_tokens")}`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify({
        card: { number: "4242424242424242", expMonth: 12, expYear: 2030, cvc: "864" }
      })
    })
    expect(tokenized.status).toBe(201)
    const token = decodeToken(await tokenized.json()).id

    const confirmed = await SELF.fetch(`${origin}${sessionPath(sessionId ?? "", "/confirm")}`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify({ paymentMethod: { _tag: "card", token } })
    })
    expect(confirmed.status).toBe(200)
    const intent = decodeIntent(await confirmed.json())
    expect(intent.state).toBe("succeeded")
    expect(intent.paymentMethod?._tag).toBe("card")

    const subscriptions = decodeSubscriptions(
      await (await SELF.fetch(`${origin}/v1/subscriptions?state=active`, {
        headers: {
          authorization: `Bearer sk_test_0123456789abcdef0123456789abcdef0123456789abcdef`
        }
      })).json()
    )
    expect(subscriptions.data).toHaveLength(1)
    expect(subscriptions.data[0]?.state).toBe("active")
    expect(subscriptions.data[0]?.firstPaymentId).toBe(started.paymentId)
  })

  it("tells the provider to send the shopper back to this checkout", async () => {
    const product = await createProduct("Ledger for small shops")
    const price = await createMonthlyPrice(product.id)
    const started = await startFromPaymentPage(product, price)

    const confirmed = await SELF.fetch(`${origin}${sessionPath(started.sessionId, "/confirm")}`, {
      method: "POST",
      headers: { host: "api.zepay.test", "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify({ paymentMethod: { _tag: "card", token: "tok_01ARZ3NDEKTSV4RRFFQ69G53DS" } })
    })
    const intent = decodeIntent(await confirmed.json())
    expect(intent.state).toBe("requires_action")
    expect(intent.attempts.at(-1)?.nextAction).toMatchObject({
      _tag: "redirect_to_url",
      returnUrl: `${origin}/checkout/?session=${started.sessionId}&returned=1`
    })
  })

  it("brings the product's description and every picture to the checkout", async () => {
    const created = await post("/v1/products", {
      name: "Ledger for small shops",
      description: "A double-entry ledger that closes the month in minutes."
    })
    expect(created.status).toBe(201)
    const product = decodeProduct(await created.json())
    const price = await createMonthlyPrice(product.id)
    expect((await uploadPicture(product.id, "cover.png")).status).toBe(201)
    expect((await uploadPicture(product.id, "shopfront.png")).status).toBe(201)

    const started = await startFromPaymentPage(product, price)
    const sessionId = new URL(started.checkoutUrl, origin).searchParams.get("session") ?? ""
    const loaded = decodeView(await (await open(sessionPath(sessionId))).json())

    expect(loaded.summary.productName).toBe("Ledger for small shops")
    expect(loaded.summary.description).toBe("A double-entry ledger that closes the month in minutes.")
    expect(loaded.summary.images).toHaveLength(2)
    expect(loaded.summary.images?.[0]).toBe(loaded.summary.imageUrl)
    expect(loaded.summary.images?.[1]).toMatch(/^\/media\//u)
  })

  it("names a session that never existed", async () => {    const response = await open(sessionPath("cs_01ARZ3NDEKTSV4RRFFQ69G5FAV"))
    expect(response.status).toBe(404)
    const body = Schema.decodeUnknownSync(
      Schema.Struct({ error: Schema.Struct({ code: Schema.String }) })
    )(await response.json())
    expect(body.error.code).toBe("checkout_session_not_found")
  })

  it("names a session whose hour has passed", async () => {
    const product = await createProduct("Expiring link")
    const price = await createMonthlyPrice(product.id)
    const started = await startFromPaymentPage(product, price)
    const sessionId = new URL(started.checkoutUrl, origin).searchParams.get("session") ?? ""

    await env.DB.prepare("UPDATE checkout_sessions SET expires_at = ? WHERE id = ?")
      .bind("2000-01-01T00:00:00.000Z", sessionId)
      .run()

    const response = await open(sessionPath(sessionId))
    expect(response.status).toBe(410)
    const body = Schema.decodeUnknownSync(
      Schema.Struct({ error: Schema.Struct({ code: Schema.String }) })
    )(await response.json())
    expect(body.error.code).toBe("checkout_session_expired")
  })

  it("stops reading one session after too many requests", async () => {
    const product = await createProduct("Busy link")
    const price = await createMonthlyPrice(product.id)
    const started = await startFromPaymentPage(product, price)
    const sessionId = new URL(started.checkoutUrl, origin).searchParams.get("session") ?? ""

    for (let attempt = 0; attempt < 60; attempt += 1) {
      expect((await open(sessionPath(sessionId))).status).toBe(200)
    }

    const limited = await open(sessionPath(sessionId))
    expect(limited.status).toBe(429)
    const body = Schema.decodeUnknownSync(
      Schema.Struct({ error: Schema.Struct({ code: Schema.String }) })
    )(await limited.json())
    expect(body.error.code).toBe("rate_limited")
  })
})
