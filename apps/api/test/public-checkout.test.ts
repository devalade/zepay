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

  it("names a session that never existed", async () => {
    const response = await open(sessionPath("cs_01ARZ3NDEKTSV4RRFFQ69G5FAV"))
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
