import { env } from "cloudflare:workers"
import { SELF, runInDurableObject } from "cloudflare:test"
import { DateTime, Effect, Predicate, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { Access, Checkout, PublicCheckout } from "@zepay/api-spec"
import { IdGenerator, PaymentIntent, Price, Product, TokenId, makeMoney, MerchantId } from "@zepay/domain"
import type { SubscriptionId } from "@zepay/domain"
import { deliveryEventById } from "../src/db/webhooks.ts"
import { runSubscriptionMaintenance } from "../src/subscriptions/maintenance.ts"
import { endAfterGrace, runRenewal } from "../src/subscriptions/renewal.ts"
import { startSubscription } from "../src/subscriptions/service.ts"
import { deliveryContext } from "../src/webhooks/context.ts"
import {
  addSimulator,
  cardPayment,
  get,
  hashOf,
  merchantId,
  otherMerchantId,
  post,
  resetData,
  seed,
  seedMerchant
} from "./fixtures.ts"

const origin = "https://api.zepay.test"
const otherKey = "sk_test_abcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdef"
const liveKey = "sk_live_0123456789abcdef0123456789abcdef0123456789abcdef"
const cardToken = Schema.decodeUnknownSync(TokenId)("tok_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const day = 86_400_000

const decodeProduct = Schema.decodeUnknownSync(Product)
const decodePrice = Schema.decodeUnknownSync(Price)
const decodeAccess = Schema.decodeUnknownSync(Access)
const decodeIntent = Schema.decodeUnknownSync(PaymentIntent)
const decodeMerchantId = Schema.decodeUnknownSync(MerchantId)

interface Item {
  readonly productId: (typeof Product.Type)["id"]
  readonly priceId: (typeof Price.Type)["id"]
}

const sell = async (name: string, type: "one_time" | "recurring" = "one_time"): Promise<Item> => {
  const product = decodeProduct(await (await post("/v1/products", { name })).json())
  const response = await post(`/v1/products/${product.id}/prices`, {
    type,
    ...(type === "recurring" ? { interval: "month" } : undefined),
    currencyPrices: [{ currency: "NGN", amount: "500000" }]
  })
  expect(response.status).toBe(201)
  return { productId: product.id, priceId: decodePrice(await response.json()).id }
}

const publicPost = (path: string, body: Readonly<Record<string, string | boolean | Readonly<Record<string, string>>>>) =>
  SELF.fetch(`${origin}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify(body)
  })

/** What a merchant's app and a shopper do: make a checkout, open it, pay. */
const buy = async (item: Item, userId: string): Promise<PaymentIntent> => {
  const made = await post("/v1/checkouts", {
    productId: item.productId,
    user: { id: userId, email: "ada@example.com" }
  })
  expect(made.status).toBe(201)
  const checkout = Schema.decodeUnknownSync(Checkout)(await made.json())
  const started = await publicPost(`/v1/public/products/${item.productId}/pay`, {
    priceId: item.priceId,
    currency: "NGN",
    consentToSaveCard: true,
    checkoutId: checkout.id,
    requestKey: crypto.randomUUID()
  })
  expect(started.status).toBe(201)
  const { sessionId } = Schema.decodeUnknownSync(PublicCheckout)(await started.json())
  const paid = await publicPost(`/v1/public/checkout_sessions/${sessionId}/confirm`, {
    paymentMethod: { _tag: "card", token: cardToken }
  })
  expect(paid.status).toBe(200)
  return decodeIntent(await paid.json())
}

const pay = async (metadata: Readonly<Record<string, string>>, captureMode: "automatic" | "manual" = "automatic") => {
  const response = await post("/v1/payments", { ...cardPayment("5000"), captureMode, metadata })
  expect(response.status).toBe(201)
  return decodeIntent(await response.json())
}

const refund = async (paymentId: string, amount: string): Promise<void> => {
  const response = await post("/v1/refunds", { paymentId, amount: { currency: "NGN", amount } })
  expect(response.status).toBe(201)
}

const accessOf = async (userId: string, key?: string): Promise<Access> => {
  const response = await get(`/v1/access/${encodeURIComponent(userId)}`, key)
  expect(response.status).toBe(200)
  return decodeAccess(await response.json())
}

const addLiveKey = async (): Promise<void> => {
  await env.DB.prepare(
    `INSERT INTO api_keys (id, merchant_id, kind, mode, key_hash, prefix, status, created_at)
     VALUES ('key_01ARZ3NDEKTSV4RRFFQ69G5FZZ', ?, 'secret', 'live', ?, ?, 'active', '2026-01-01T00:00:00.000Z')`
  )
    .bind(merchantId, await hashOf(liveKey), liveKey.slice(0, 12))
    .run()
}

const isDurableObjectStub = (value: unknown): value is DurableObjectStub =>
  Predicate.isObject(value) && "fetch" in value && Predicate.isFunction(value.fetch)

/**
 * A live charge needs a real provider, so the payment is authorized with the
 * test simulator and marked live before its money is taken.
 */
const payLive = async (metadata: Readonly<Record<string, string>>) => {
  const authorized = await pay(metadata, "manual")
  const stub: unknown = env.PAYMENT.get(env.PAYMENT.idFromName(authorized.id))
  if (!isDurableObjectStub(stub)) {
    throw new Error("the payment namespace did not hand back a durable object stub")
  }
  await runInDurableObject(stub, (_instance, state) => {
    state.storage.sql.exec("UPDATE receipt SET key_mode = 'live'")
  })
  await env.DB.prepare("UPDATE payments SET key_mode = 'live' WHERE id = ?").bind(authorized.id).run()
  expect((await post(`/v1/payments/${authorized.id}/capture`, {}, liveKey)).status).toBe(200)
}

const mintSubscriptionId = (): Promise<SubscriptionId> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const ids = yield* IdGenerator
      return yield* ids.subscriptionId()
    }).pipe(Effect.provide(IdGenerator.layer))
  )

/** A subscription whose first payment was made a while ago. */
const subscribed = async (item: Item, userId: string, methodKind: "card" | "mobile_money", daysAgo: number) => {
  const id = await mintSubscriptionId()
  const first = await pay({ user_id: userId, product_id: item.productId, subscription_id: id })
  await Effect.runPromise(
    startSubscription(env, {
      subscriptionId: id,
      merchantId: decodeMerchantId(merchantId),
      productId: item.productId,
      priceId: item.priceId,
      subscriberEmail: "ada@example.com",
      amount: makeMoney(500_000n, "NGN"),
      interval: "month",
      methodKind,
      ...(methodKind === "card" ? { cardToken } : undefined),
      paymentId: first.id,
      at: new Date(Date.now() - daysAgo * day).toISOString()
    })
  )
  return id
}

beforeEach(async () => {
  await resetData()
  await seed()
  await addSimulator()
})

describe("access", () => {
  it("is empty for a user nobody has heard of", async () => {
    expect(await accessOf("nobody")).toEqual({ userId: "nobody", products: [] })
  })

  it("comes with a paid checkout and goes with a full refund", async () => {
    const item = await sell("Ledger")
    const paid = await buy(item, "team/42 é")

    const access = await accessOf("team/42 é")
    expect(access.userId).toBe("team/42 é")
    expect(access.products.map(({ productId, name, kind, until }) => ({ productId, name, kind, until }))).toEqual([
      { productId: item.productId, name: "Ledger", kind: "purchase", until: undefined }
    ])

    await refund(paid.id, "100000")
    expect((await accessOf("team/42 é")).products).toHaveLength(1)
    await refund(paid.id, "400000")
    expect((await accessOf("team/42 é")).products).toEqual([])
  })

  it("counts a payment the merchant made itself, once its money is taken", async () => {
    const item = await sell("Ledger")
    const held = await pay({ user_id: "user-7", product_id: item.productId }, "manual")
    expect((await accessOf("user-7")).products).toEqual([])

    expect((await post(`/v1/payments/${held.id}/capture`, {})).status).toBe(200)

    expect((await accessOf("user-7")).products).toHaveLength(1)
  })

  it("never shows one merchant another's buyers or products", async () => {
    await seedMerchant(otherMerchantId, otherKey)
    const item = await sell("Ledger")
    await buy(item, "user-7")

    expect((await accessOf("user-7", otherKey)).products).toEqual([])

    // Naming someone else's product in its own payment gives nothing either.
    const added = await post("/v1/connector_accounts", { connector: "simulator", credentials: {} }, otherKey)
    expect(added.status).toBe(201)
    const response = await post(
      "/v1/payments",
      { ...cardPayment("5000"), metadata: { user_id: "user-7", product_id: item.productId } },
      otherKey
    )
    expect(decodeIntent(await response.json()).state).toBe("succeeded")
    expect((await accessOf("user-7", otherKey)).products).toEqual([])
  })

  it("keeps test and live apart", async () => {
    await addLiveKey()
    const tried = await sell("Tried")
    const bought = await sell("Bought")
    await buy(tried, "user-7")
    await payLive({ user_id: "user-7", product_id: bought.productId })

    expect((await accessOf("user-7")).products.map((entry) => entry.name)).toEqual(["Tried"])
    expect((await accessOf("user-7", liveKey)).products.map((entry) => entry.name)).toEqual(["Bought"])
  })

  it("gives a subscription until the end of the period paid for", async () => {
    const item = await sell("Monthly ledger", "recurring")
    await buy(item, "user-7")

    const [entry] = (await accessOf("user-7")).products
    expect(entry?.kind).toBe("subscription")
    const until = entry?.until === undefined ? 0 : DateTime.toEpochMillis(entry.until)
    expect(until - Date.now()).toBeGreaterThan(27 * day)

    await env.DB.prepare("UPDATE subscriptions SET current_period_end = '2026-01-01T00:00:00.000Z'").run()
    expect((await accessOf("user-7")).products).toEqual([])
  })

  it("keeps a subscription's access through the grace period, then ends it", async () => {
    const item = await sell("Monthly ledger", "recurring")
    const id = await subscribed(item, "user-7", "mobile_money", 32)
    expect((await accessOf("user-7")).products).toEqual([])

    await Effect.runPromise(runSubscriptionMaintenance(env, Date.now()))

    const [entry] = (await accessOf("user-7")).products
    expect(entry?.kind).toBe("subscription")
    expect(entry?.until === undefined ? 0 : DateTime.toEpochMillis(entry.until)).toBeGreaterThan(Date.now())

    await Effect.runPromise(endAfterGrace(env, id, new Date(Date.now() + 30 * day).toISOString()))
    expect((await accessOf("user-7")).products).toEqual([])
  })

  it("names the same user on the subscription's webhook", async () => {
    await post("/v1/webhook_endpoints", { url: "https://merchant.test/zepay", events: ["subscription.created"] })
    await buy(await sell("Monthly ledger", "recurring"), "user-7")

    const delivery = await env.DB.prepare("SELECT event_id FROM webhook_deliveries").first<{ event_id: string }>()
    const stored = await Effect.runPromise(deliveryEventById(env.DB, delivery?.event_id ?? ""))
    const context = stored === undefined ? undefined : await Effect.runPromise(deliveryContext(env.DB, stored))

    expect(context).toEqual({ mode: "test", user: { id: "user-7", email: "ada@example.com" } })
  })

  it("carries the user onto a renewal, which adds no second entry", async () => {
    const item = await sell("Monthly ledger", "recurring")
    const id = await subscribed(item, "user-7", "card", 32)

    const outcome = await Effect.runPromise(runRenewal(env, id, new Date().toISOString()))

    expect(outcome.outcome).toBe("renewed")
    const renewal = decodeIntent(await (await get(`/v1/payments/${outcome.paymentId}`)).json())
    expect(renewal.metadata["user_id"]).toBe("user-7")
    expect((await accessOf("user-7")).products.map((entry) => entry.kind)).toEqual(["subscription"])
  })

  it("prefers a purchase, and falls back to the subscription when it is refunded", async () => {
    const lifetime = await sell("Ledger")
    const response = await post(`/v1/products/${lifetime.productId}/prices`, {
      type: "recurring",
      interval: "month",
      currencyPrices: [{ currency: "NGN", amount: "500000" }]
    })
    const monthly = { ...lifetime, priceId: decodePrice(await response.json()).id }
    await buy(monthly, "user-7")
    const once = await buy(lifetime, "user-7")

    expect((await accessOf("user-7")).products.map((entry) => entry.kind)).toEqual(["purchase"])
    await refund(once.id, "500000")
    expect((await accessOf("user-7")).products.map((entry) => entry.kind)).toEqual(["subscription"])
  })
})
