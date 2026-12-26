import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { DateTime, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { Checkout, CheckoutSessionView, PublicCheckout, PublicQuote } from "@zepay/api-spec"
import { PaymentIntent, Price, Product } from "@zepay/domain"
import type { Price as PriceBody, Product as ProductBody } from "@zepay/domain"
import {
  addSimulator,
  expectErrorCode,
  get,
  hashOf,
  merchantId,
  otherMerchantId,
  post,
  postWithKey,
  resetData,
  seed,
  seedMerchant
} from "./fixtures.ts"

const origin = "https://api.zepay.test"
const otherKey = "sk_test_abcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdef"
const liveKey = "sk_live_0123456789abcdef0123456789abcdef0123456789abcdef"

interface Body {
  readonly [field: string]: string | boolean | undefined | Body
}

const decodeProduct = Schema.decodeUnknownSync(Product)
const decodePrice = Schema.decodeUnknownSync(Price)
const decodeCheckout = Schema.decodeUnknownSync(Checkout)
const decodeQuote = Schema.decodeUnknownSync(PublicQuote)
const decodeStarted = Schema.decodeUnknownSync(PublicCheckout)
const decodeSession = Schema.decodeUnknownSync(CheckoutSessionView)

const createProduct = async (name: string): Promise<ProductBody> => {
  const response = await post("/v1/products", { name })
  expect(response.status).toBe(201)
  return decodeProduct(await response.json())
}

const createPrice = async (productId: string, type: "one_time" | "recurring" = "one_time"): Promise<PriceBody> => {
  const response = await post(`/v1/products/${productId}/prices`, {
    type,
    ...(type === "recurring" ? { interval: "month" } : undefined),
    currencyPrices: [{ currency: "NGN", amount: "800000" }]
  })
  expect(response.status).toBe(201)
  return decodePrice(await response.json())
}

const sell = async (name: string, type: "one_time" | "recurring" = "one_time") => {
  const product = await createProduct(name)
  return { product, price: await createPrice(product.id, type) }
}

const makeCheckout = async (body: Body): Promise<Checkout> => {
  const response = await post("/v1/checkouts", body)
  expect(response.status).toBe(201)
  return decodeCheckout(await response.json())
}

const messageOf = async (body: Body): Promise<string> => (await post("/v1/checkouts", body)).text()

const publicPost = (path: string, body: Body): Promise<Response> =>
  SELF.fetch(`${origin}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify(body)
  })

const payPage = (product: ProductBody, price: PriceBody, extra: Body): Promise<Response> =>
  publicPost(`/v1/public/products/${product.id}/pay`, {
    priceId: price.id,
    currency: "NGN",
    consentToSaveCard: true,
    requestKey: "one-page-load",
    ...extra
  })

const confirm = async (sessionId: string) => {
  const response = await publicPost(`/v1/public/checkout_sessions/${sessionId}/confirm`, {
    paymentMethod: { _tag: "card", token: "tok_01ARZ3NDEKTSV4RRFFQ69G5FAV" }
  })
  expect(response.status).toBe(200)
  return Schema.decodeUnknownSync(PaymentIntent)(await response.json())
}

const summaryOf = async (sessionId: string) =>
  decodeSession(await (await SELF.fetch(`${origin}/v1/public/checkout_sessions/${sessionId}`)).json()).summary

const quoteOf = (productId: string, checkoutId: string): Promise<Response> =>
  SELF.fetch(`${origin}/v1/public/products/${productId}/quote?currency=NGN&checkout=${checkoutId}`)

beforeEach(async () => {
  await resetData()
  await seed()
  await addSimulator()
})

describe("checkouts", () => {
  it("carries the user from the app to a paid payment and back", async () => {
    const { product, price } = await sell("Ledger")
    const checkout = await makeCheckout({
      productId: product.id,
      priceId: price.id,
      user: { id: "  user-7  ", email: "ada@example.com" },
      returnUrl: "https://app.example.com/done?tab=billing"
    })
    expect(checkout.url).toMatch(new RegExp(`/p/${product.id}\\?checkout=${checkout.id}$`))

    const quoted = await quoteOf(product.id, checkout.id)
    const quote = decodeQuote(await quoted.json())
    expect(quote.checkout).toEqual({
      email: "ada@example.com",
      returnUrl: "https://app.example.com/done?tab=billing",
      priceId: price.id
    })

    const started = decodeStarted(
      await (
        await payPage(product, price, { checkoutId: checkout.id, email: "else@example.com", userId: "someone-else" })
      ).json()
    )
    const paid = await confirm(started.sessionId)

    expect(paid.state).toBe("succeeded")
    expect(paid.metadata["user_id"]).toBe("user-7")
    expect(paid.metadata["checkout_id"]).toBe(checkout.id)
    expect(paid.metadata["subscriber_email"]).toBe("ada@example.com")
    expect((await summaryOf(started.sessionId)).returnUrl).toBe(
      `https://app.example.com/done?tab=billing&payment_id=${paid.id}`
    )
  })

  it("starts a subscription with the checkout's email", async () => {
    const { product, price } = await sell("Monthly ledger", "recurring")
    const checkout = await makeCheckout({ productId: product.id, user: { id: "user-7", email: "ada@example.com" } })

    const started = decodeStarted(await (await payPage(product, price, { checkoutId: checkout.id })).json())
    const paid = await confirm(started.sessionId)

    expect(paid.metadata["user_id"]).toBe("user-7")
    expect((await summaryOf(started.sessionId)).returnUrl).toBeUndefined()
    const page = await (await get("/v1/subscriptions")).text()
    expect(page).toContain("ada@example.com")
  })

  it("never takes a user ID from the page", async () => {
    const { product, price } = await sell("Ledger")

    const started = decodeStarted(await (await payPage(product, price, { userId: "user-7" })).json())
    const paid = await confirm(started.sessionId)

    expect(paid.metadata["user_id"]).toBeUndefined()
  })

  it("charges in the mode of the key that made it", async () => {
    // The merchant also has a live key, which alone would make the page charge
    // live, where the test simulator cannot be used.
    await env.DB.prepare(
      `INSERT INTO api_keys (id, merchant_id, kind, mode, key_hash, prefix, status, created_at)
       VALUES ('key_01ARZ3NDEKTSV4RRFFQ69G5FZZ', ?, 'secret', 'live', ?, ?, 'active', '2026-01-01T00:00:00.000Z')`
    )
      .bind(merchantId, await hashOf(liveKey), liveKey.slice(0, 12))
      .run()
    const { product, price } = await sell("Ledger")
    const checkout = await makeCheckout({ productId: product.id, user: { id: "user-7" } })

    const started = decodeStarted(await (await payPage(product, price, { checkoutId: checkout.id })).json())

    expect((await confirm(started.sessionId)).state).toBe("succeeded")
  })

  it("works only for its own product, for a day", async () => {
    const first = await sell("Ledger")
    const second = await sell("Invoices")
    const checkout = await makeCheckout({ productId: first.product.id, user: { id: "user-7" } })

    await expectErrorCode(await quoteOf(second.product.id, checkout.id), 404, "checkout_link_invalid")
    await expectErrorCode(
      await payPage(second.product, second.price, { checkoutId: checkout.id }),
      404,
      "checkout_link_invalid"
    )
    await expectErrorCode(await quoteOf(first.product.id, "chk_nonsense"), 404, "checkout_link_invalid")

    const lifetime = DateTime.toEpochMillis(checkout.expiresAt) - Date.now()
    expect(lifetime).toBeGreaterThan(23 * 3_600_000)
    expect(lifetime).toBeLessThanOrEqual(24 * 3_600_000)
    await env.DB.prepare("UPDATE checkouts SET expires_at = '2026-01-01T00:00:00.000Z'").run()
    await expectErrorCode(await quoteOf(first.product.id, checkout.id), 404, "checkout_link_invalid")
    await expectErrorCode(
      await payPage(first.product, first.price, { checkoutId: checkout.id }),
      404,
      "checkout_link_invalid"
    )
  })

  it.each([
    ["https://app.example.com/done", 201],
    ["http://localhost:3000/done", 201],
    ["http://127.0.0.1/done", 201],
    ["http://app.example.com/done", 422],
    ["javascript:alert(1)", 422],
    ["/done", 422]
  ])("answers %s as a return address with %i", async (returnUrl, status) => {
    const { product } = await sell("Ledger")

    const response = await post("/v1/checkouts", { productId: product.id, user: { id: "user-7" }, returnUrl })

    expect(response.status).toBe(status)
  })

  it("says which field is wrong", async () => {
    const { product } = await sell("Ledger")
    const other = await sell("Invoices")
    const bare = await createProduct("No price yet")
    const user = { id: "user-7" }

    expect(await messageOf({ productId: product.id, user: { id: "   " } })).toContain("user.id must be 1 to 200")
    expect(await messageOf({ productId: product.id, user: { id: "u".repeat(201) } })).toContain("user.id must be")
    expect(await messageOf({ productId: product.id, user: { id: "user-7", email: "nope" } })).toContain("user.email")
    expect(await messageOf({ productId: bare.id, user })).toContain("productId has no active price")
    expect(await messageOf({ productId: product.id, priceId: other.price.id, user })).toContain("priceId is not")
    await env.DB.prepare("UPDATE products SET active = 0 WHERE id = ?").bind(product.id).run()
    expect(await messageOf({ productId: product.id, user })).toContain("productId is archived")
  })

  it("is made once per idempotency key, and never for another merchant's product", async () => {
    await seedMerchant(otherMerchantId, otherKey)
    const { product } = await sell("Ledger")
    const body = { productId: product.id, user: { id: "user-7" } }

    const first = decodeCheckout(await (await postWithKey("/v1/checkouts", body, "same")).json())
    const again = decodeCheckout(await (await postWithKey("/v1/checkouts", body, "same")).json())

    expect(again).toEqual(first)
    await expectErrorCode(
      await postWithKey("/v1/checkouts", { ...body, user: { id: "user-8" } }, "same"),
      409,
      "idempotency_conflict"
    )
    await expectErrorCode(await post("/v1/checkouts", body, otherKey), 404, "product_not_found")
  })
})
