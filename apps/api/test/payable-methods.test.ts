import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { PublicQuote } from "@zepay/api-spec"
import { Price, Product } from "@zepay/domain"
import {
  addSimulator,
  apiKey,
  cardPayment,
  eventsOf,
  expectErrorCode,
  get,
  hashOf,
  merchantId,
  post,
  resetData,
  seed
} from "./fixtures.ts"

const decodeProduct = Schema.decodeUnknownSync(Product)
const decodePrice = Schema.decodeUnknownSync(Price)
const decodeQuote = Schema.decodeUnknownSync(PublicQuote)
const decodePayments = Schema.decodeUnknownSync(
  Schema.Struct({ data: Schema.Array(Schema.Struct({ id: Schema.String, state: Schema.String })) })
)

const createProduct = async () => {
  const response = await post("/v1/products", { name: "Ledger" })
  expect(response.status).toBe(201)
  return decodeProduct(await response.json())
}

const createPrice = async (productId: string, currency: string) => {
  const response = await post(`/v1/products/${productId}/prices`, {
    type: "one_time",
    currencyPrices: [{ currency, amount: "5000" }]
  })
  expect(response.status).toBe(201)
  return decodePrice(await response.json())
}

const quoteOf = (productId: string, currency = "NGN"): Promise<Response> =>
  SELF.fetch(`https://api.zepay.test/v1/public/products/${productId}/quote?currency=${currency}`)

const methodsOf = async (currency = "NGN") => {
  const product = await createProduct()
  await createPrice(product.id, currency)
  return decodeQuote(await (await quoteOf(product.id, currency)).json()).methods
}

const addLiveKey = async () => {
  const live = "sk_live_0123456789abcdef0123456789abcdef0123456789abcdef"
  await env.DB.prepare(
    `INSERT INTO api_keys (id, merchant_id, kind, mode, key_hash, prefix, status, created_at)
     VALUES ('key_live', ?, 'secret', 'live', ?, ?, 'active', '2026-01-01T00:00:00.000Z')`
  )
    .bind(merchantId, await hashOf(live), live.slice(0, 12))
    .run()
}

const expectFailedPayment = async (response: Response) => {
  await expectErrorCode(response, 422, "no_eligible_connector")
  const page = decodePayments(await (await get("/v1/payments", apiKey)).json())
  expect(page.data.map((payment) => payment.state)).toEqual(["failed"])
  const events = await eventsOf(page.data[0]?.id ?? "")
  expect(events.at(-1)).toBe("payment_failed")
  const entries = await env.DB.prepare("SELECT COUNT(*) AS total FROM ledger_entries").first<{ total: number }>()
  expect(entries?.total).toBe(0)
}

beforeEach(async () => {
  await resetData()
  await seed()
})

describe("the methods a payment page offers", () => {
  it("offers none when the seller has no provider account", async () => {
    expect(await methodsOf()).toEqual([])
  })

  it("offers what an enabled account can take", async () => {
    await addSimulator()
    expect(await methodsOf()).toContain("card")
  })

  it("offers none from a disabled account", async () => {
    await addSimulator()
    await env.DB.prepare("UPDATE connector_accounts SET status = 'disabled'").run()
    expect(await methodsOf()).toEqual([])
  })

  it("leaves the simulator out once the seller charges live", async () => {
    await addSimulator()
    await addLiveKey()
    expect(await methodsOf()).toEqual([])
  })

  it("says a product without an active price is not for sale", async () => {
    const product = await createProduct()
    await expectErrorCode(await quoteOf(product.id), 404, "price_not_found")
  })
})

describe("confirming a payment no account can take", () => {
  it("fails it when the seller has no provider account", async () => {
    await expectFailedPayment(await post("/v1/payments", cardPayment()))
  })

  it("fails it when no account supports the payment", async () => {
    await addSimulator()
    await env.DB.prepare(
      "UPDATE connector_accounts SET capabilities_json = json_set(capabilities_json, '$.currencies', json('[\"USD\"]'))"
    ).run()
    await expectFailedPayment(await post("/v1/payments", cardPayment()))
  })

  it("fails it when the only account's keys are not usable", async () => {
    await addSimulator()
    await env.DB.prepare("UPDATE connector_accounts SET connector = 'stripe'").run()
    const response = await post("/v1/payments", cardPayment())
    expect(response.ok).toBe(false)
    const page = decodePayments(await (await get("/v1/payments", apiKey)).json())
    expect(page.data.map((payment) => payment.state)).toEqual(["failed"])
  })
})
