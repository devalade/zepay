import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { Checkout, ConnectorAccountPage, MerchantProfile, PaymentPage, ProductPage } from "@zepay/api-spec"
import { PaymentIntent, Price, Product } from "@zepay/domain"
import {
  addSimulator,
  apiKey,
  cardPayment,
  expectErrorCode,
  get,
  hashOf,
  merchantId,
  otherMerchantId,
  patch,
  post,
  resetData,
  seed,
  seedMerchant
} from "./fixtures.ts"

const origin = "https://api.zepay.test"
const otherKey = "sk_test_abcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdef"
const liveKey = "sk_live_0123456789abcdef0123456789abcdef0123456789abcdef"
const sessionToken = "browser-session"

const decodeProduct = Schema.decodeUnknownSync(Product)
const decodePrice = Schema.decodeUnknownSync(Price)
const decodeProfile = Schema.decodeUnknownSync(MerchantProfile)

const turnLiveOn = async () => {
  await env.DB.prepare(
    `INSERT INTO api_keys (id, merchant_id, kind, mode, key_hash, prefix, status, created_at)
     VALUES ('key_live', ?, 'secret', 'live', ?, ?, 'active', '2026-01-01T00:00:00.000Z')`
  )
    .bind(merchantId, await hashOf(liveKey), liveKey.slice(0, 12))
    .run()
}

const makeProduct = async (body: { readonly name: string; readonly key?: string }, key = apiKey) => {
  const response = await post("/v1/products", body, key)
  expect(response.status).toBe(201)
  return decodeProduct(await response.json())
}

const priceBody = (amount: string, key?: string) => ({
  type: "one_time",
  currencyPrices: [{ currency: "NGN", amount }],
  ...(key === undefined ? undefined : { key })
})

const makePrice = async (productId: string, amount: string, key?: string) => {
  const response = await post(`/v1/products/${productId}/prices`, priceBody(amount, key))
  expect(response.status).toBe(201)
  return decodePrice(await response.json())
}

const productNames = async (key: string) =>
  Schema.decodeUnknownSync(ProductPage)(await (await get("/v1/products", key)).json()).data.map(({ name }) => name)

const pay = async () => {
  const response = await post("/v1/payments", { ...cardPayment(), captureMode: "manual" })
  expect(response.status).toBe(201)
  return Schema.decodeUnknownSync(PaymentIntent)(await response.json())
}

const browser = (path: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers)
  headers.set("cookie", `zepay_session=${sessionToken}`)
  headers.set("authorization", "Bearer ")
  headers.set("idempotency-key", crypto.randomUUID())
  if (init.body !== undefined) {
    headers.set("content-type", "application/json")
  }
  return SELF.fetch(`${origin}${path}`, { ...init, headers })
}

const switchTo = (mode: "test" | "live") => browser("/v1/auth/mode", { method: "PUT", body: JSON.stringify({ mode }) })

const profile = async () => decodeProfile(await (await browser("/v1/merchant")).json())

beforeEach(async () => {
  await resetData()
  await seed()
})

describe("test and live", () => {
  it("keeps products and provider accounts apart", async () => {
    await turnLiveOn()
    const tried = await makeProduct({ name: "Tried" })
    await makeProduct({ name: "Sold" }, liveKey)
    const simulator = await addSimulator()

    expect(await productNames(apiKey)).toEqual(["Tried"])
    expect(await productNames(liveKey)).toEqual(["Sold"])
    await expectErrorCode(await get(`/v1/products/${tried.id}`, liveKey), 404, "product_not_found")
    await expectErrorCode(await patch(`/v1/products/${tried.id}`, { name: "Changed" }, liveKey), 404, "product_not_found")

    const accounts = await (await get("/v1/connector_accounts", liveKey)).json()
    expect(Schema.decodeUnknownSync(ConnectorAccountPage)(accounts).data).toEqual([])
    await expectErrorCode(
      await patch(`/v1/connector_accounts/${simulator.id}`, { status: "disabled" }, liveKey),
      422,
      "validation_failed"
    )
  })

  it("sells a live product only while the seller has a live key", async () => {
    await turnLiveOn()
    const sold = await makeProduct({ name: "Sold" }, liveKey)
    expect((await post(`/v1/products/${sold.id}/prices`, priceBody("5000"), liveKey)).status).toBe(201)
    const page = `${origin}/v1/public/products/${sold.id}/quote?currency=NGN`
    expect((await SELF.fetch(page)).status).toBe(200)
    await env.DB.prepare("UPDATE api_keys SET status = 'revoked' WHERE mode = 'live'").run()
    await expectErrorCode(await SELF.fetch(page), 404, "product_not_found")
  })

  it("lets nobody act on a payment from another business or the other mode", async () => {
    await turnLiveOn()
    await seedMerchant(otherMerchantId, otherKey)
    await addSimulator()
    const payment = await pay()
    for (const key of [otherKey, liveKey]) {
      await expectErrorCode(await get(`/v1/payments/${payment.id}`, key), 404, "payment_not_found")
      await expectErrorCode(await post(`/v1/payments/${payment.id}/capture`, {}, key), 404, "payment_not_found")
      await expectErrorCode(await post(`/v1/payments/${payment.id}/cancel`, {}, key), 404, "payment_not_found")
      await expectErrorCode(await post(`/v1/payments/${payment.id}/confirm`, {}, key), 404, "payment_not_found")
      await expectErrorCode(await post("/v1/refunds", { paymentId: payment.id }, key), 404, "payment_not_found")
      const list = await (await get("/v1/payments", key)).json()
      expect(Schema.decodeUnknownSync(PaymentPage)(list).data).toEqual([])
    }
    expect((await post(`/v1/payments/${payment.id}/capture`, {})).status).toBe(200)
  })

  it("switches a signed-in browser, once live is on, and back when live ends", async () => {
    const later = new Date(Date.now() + 3_600_000).toISOString()
    await env.DB.prepare(
      `INSERT INTO sessions (token_hash, merchant_id, mode, created_at, last_seen_at, expires_at)
       VALUES (?, ?, 'test', ?, ?, ?)`
    )
      .bind(await hashOf(sessionToken), merchantId, later, later, later)
      .run()
    expect(await profile()).toMatchObject({ mode: "test", live: false })
    await expectErrorCode(await switchTo("live"), 403, "forbidden")

    await turnLiveOn()
    expect((await switchTo("live")).status).toBe(200)
    expect(await profile()).toMatchObject({ mode: "live", live: true })

    await env.DB.prepare("UPDATE api_keys SET status = 'revoked' WHERE mode = 'live'").run()
    expect(await profile()).toMatchObject({ mode: "test", live: false })
  })
})

describe("keys for products and prices", () => {
  it("names one product in each mode", async () => {
    await turnLiveOn()
    const pro = await makeProduct({ name: "Pro", key: "pro" })
    expect(pro.key).toBe("pro")
    await makeProduct({ name: "Pro", key: "pro" }, liveKey)
    await expectErrorCode(await post("/v1/products", { name: "Other", key: "pro" }), 422, "validation_failed")
    await expectErrorCode(await post("/v1/products", { name: "Other", key: "Pro.Plan" }), 422, "validation_failed")
    const renamed = await patch(`/v1/products/${pro.id}`, { key: null })
    expect(decodeProduct(await renamed.json()).key).toBeUndefined()
  })

  it("moves a price's key to the price that takes its place", async () => {
    const pro = await makeProduct({ name: "Pro", key: "pro" })
    const old = await makePrice(pro.id, "5000", "once")
    const next = await makePrice(pro.id, "6000", "once")
    const rows = await env.DB.prepare("SELECT id, active FROM prices ORDER BY active").all<{ id: string; active: number }>()
    expect(rows.results).toEqual([
      { id: old.id, active: 0 },
      { id: next.id, active: 1 }
    ])
    await expectErrorCode(await patch(`/v1/prices/${old.id}`, { active: true }), 422, "validation_failed")
  })

  it("opens a checkout by key", async () => {
    const pro = await makeProduct({ name: "Pro", key: "pro" })
    const once = await makePrice(pro.id, "5000", "once")
    const priceOf = async (productId: string) => {
      const response = await post("/v1/checkouts", { productId, user: { id: "user-7" } })
      expect(response.status).toBe(201)
      const { id, url } = Schema.decodeUnknownSync(Checkout)(await response.json())
      expect(url).toContain(`/p/${pro.id}?`)
      return (await env.DB.prepare("SELECT price_id FROM checkouts WHERE id = ?").bind(id).first<{ price_id: string | null }>())
        ?.price_id
    }
    expect(await priceOf("pro")).toBeNull()
    expect(await priceOf("pro.once")).toBe(once.id)
    for (const productId of ["prp", "pro.yearly"]) {
      await expectErrorCode(await post("/v1/checkouts", { productId, user: { id: "user-7" } }), 422, "validation_failed")
    }
  })
})
