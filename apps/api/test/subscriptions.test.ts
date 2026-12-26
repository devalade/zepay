import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { Effect, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import {
  PublicCheckout,
  SubscriberView,
  SubscriptionCounts,
  SubscriptionDetail,
  SubscriptionPage
} from "@zepay/api-spec"
import {
  IdGenerator,
  MerchantId,
  PaymentId,
  PaymentIntent,
  Price,
  Product,
  SubscriptionId,
  TokenId,
  makeMoney
} from "@zepay/domain"
import type { Price as PriceBody, Product as ProductBody } from "@zepay/domain"
import {
  addSimulator,
  expectErrorCode,
  get,
  post,
  resetData,
  seed
} from "./fixtures.ts"
import { signSubscriberToken, subscriberLinkLifetimeMs } from "../src/subscriptions/links.ts"
import { runSubscriptionMaintenance } from "../src/subscriptions/maintenance.ts"
import { endAfterGrace, runRenewal } from "../src/subscriptions/renewal.ts"
import { renewSubscription, startSubscription } from "../src/subscriptions/service.ts"
import { lastOutboxMail } from "../src/db/mail.ts"

const decodeProduct = Schema.decodeUnknownSync(Product)
const decodePrice = Schema.decodeUnknownSync(Price)
const decodeCheckout = Schema.decodeUnknownSync(PublicCheckout)
const decodeCounts = Schema.decodeUnknownSync(SubscriptionCounts)
const decodePage = Schema.decodeUnknownSync(SubscriptionPage)
const decodeDetail = Schema.decodeUnknownSync(SubscriptionDetail)
const decodeView = Schema.decodeUnknownSync(SubscriberView)
const decodeSubscriptionId = Schema.decodeSync(SubscriptionId)
const decodeMerchantId = Schema.decodeSync(MerchantId)
const decodePaymentId = Schema.decodeSync(PaymentId)
const decodeTokenId = Schema.decodeSync(TokenId)

let subscriptionId = decodeSubscriptionId("sub_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const cardToken = decodeTokenId("tok_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const merchantId = decodeMerchantId("mer_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const firstPaymentId = decodePaymentId("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")

const createProduct = async (name: string): Promise<ProductBody> => {
  const response = await post("/v1/products", { name })
  expect(response.status).toBe(201)
  return decodeProduct(await response.json())
}

const createPrice = async (productId: string, amount: string): Promise<PriceBody> => {
  const response = await post(`/v1/products/${productId}/prices`, {
    type: "recurring",
    interval: "month",
    currencyPrices: [{ currency: "NGN", amount }]
  })
  expect(response.status).toBe(201)
  return decodePrice(await response.json())
}

const publicPay = (productId: string, body: unknown) =>
  SELF.fetch(`https://api.zepay.test/v1/public/products/${productId}/pay`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  })

const confirmSession = (sessionId: string, method: unknown) =>
  SELF.fetch(`https://api.zepay.test/v1/public/checkout_sessions/${sessionId}/confirm`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": crypto.randomUUID()
    },
    body: JSON.stringify({ paymentMethod: method })
  })

const subscriptionOf = async (id: string): Promise<SubscriptionDetail> => {
  const response = await get(`/v1/subscriptions/${id}`)
  expect(response.status).toBe(200)
  return decodeDetail(await response.json())
}

const start = async (input: {
  readonly productId: ProductBody
  readonly priceId: PriceBody
  readonly amount: bigint
  readonly methodKind: "card" | "mobile_money"
  readonly at: string
}) =>
  Effect.runPromise(
    startSubscription(
      env,
      input.methodKind === "card"
        ? {
            subscriptionId,
            merchantId,
            productId: input.productId.id,
            priceId: input.priceId.id,
            subscriberEmail: "shopper@example.test",
            amount: makeMoney(input.amount, "NGN"),
            interval: "month",
            methodKind: input.methodKind,
            cardToken,
            paymentId: firstPaymentId,
            at: input.at
          }
        : {
            subscriptionId,
            merchantId,
            productId: input.productId.id,
            priceId: input.priceId.id,
            subscriberEmail: "shopper@example.test",
            amount: makeMoney(input.amount, "NGN"),
            interval: "month",
            methodKind: input.methodKind,
            paymentId: firstPaymentId,
            at: input.at
          }
    )
  )

const metadataOf = async (paymentId: string) => {
  const response = await get(`/v1/payments/${paymentId}`)
  expect(response.status).toBe(200)
  return Schema.decodeUnknownSync(PaymentIntent)(await response.json()).metadata
}

const reminderKindsOf = async (): Promise<ReadonlyArray<string>> => {
  const rows = await env.DB.prepare(
    "SELECT kind FROM subscription_reminders WHERE subscription_id = ? ORDER BY sent_at ASC"
  )
    .bind(subscriptionId)
    .all<{ kind: string }>()
  return rows.results.map((row) => row.kind)
}

const tokenFor = async (id: SubscriptionId): Promise<string> =>
  Effect.runPromise(
    signSubscriberToken(env.VAULT_KEY ?? "", id, Date.now() + subscriberLinkLifetimeMs)
  )

const mintSubscriptionId = (): Promise<SubscriptionId> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const ids = yield* IdGenerator
      return yield* ids.subscriptionId()
    }).pipe(Effect.provide(IdGenerator.layer))
  )

beforeEach(async () => {
  await resetData()
  await seed()
  subscriptionId = await mintSubscriptionId()
})

describe("subscriptions", () => {
  it("activates the subscription when the first payment on the page succeeds", async () => {
    await addSimulator()
    const endpoint = await post("/v1/webhook_endpoints", {
      url: "https://merchant.test/zepay",
      events: ["subscription.created"]
    })
    expect(endpoint.status).toBe(201)
    const product = await createProduct("Monthly ledger")
    const price = await createPrice(product.id, "8000000")

    const started = decodeCheckout(
      await (
        await publicPay(product.id, {
          priceId: price.id,
          currency: "NGN",
          email: "shopper@example.test",
          consentToSaveCard: true,
          requestKey: "first-payment-request"
        })
      ).json()
    )
    const session = new URL(started.checkoutUrl, "https://api.zepay.test").searchParams.get("session")
    expect(session).not.toBeNull()
    const confirmed = await confirmSession(session ?? "", {
      _tag: "card",
      token: cardToken
    })
    expect(confirmed.status).toBe(200)

    const counts = decodeCounts(await (await get("/v1/subscription_counts")).json())
    expect(counts.active).toBe(1)
    expect(counts.mrr).toEqual({ currency: "NGN", amount: 8_000_000n })
    for (const [filter, all, amount] of [
      [`productId=${product.id}`, 1, 8_000_000n],
      [`q=${encodeURIComponent(product.name)}`, 1, 8_000_000n],
      ["q=nobody", 0, 0n]
    ] as const) {
      const found = decodeCounts(await (await get(`/v1/subscription_counts?${filter}`)).json())
      expect(found).toMatchObject({ all, active: all, mrr: { amount } })
      expect(decodePage(await (await get(`/v1/subscriptions?${filter}`)).json()).data).toHaveLength(all)
    }

    const page = decodePage(await (await get("/v1/subscriptions?state=active")).json())
    expect(page.data).toHaveLength(1)
    const subscription = page.data[0]
    expect(subscription?.state).toBe("active")
    expect(subscription?.cardToken).toBe(cardToken)
    expect(subscription?.firstPaymentId).toBe(started.paymentId)

    const detail = await subscriptionOf(subscription?.id ?? "")
    expect(detail.periods).toHaveLength(1)
    expect(detail.periods[0]?.state).toBe("paid")

    const delivery = await env.DB.prepare(
      "SELECT event_id FROM webhook_deliveries WHERE merchant_id = ?"
    )
      .bind(Schema.decodeUnknownSync(MerchantId)(subscription?.merchantId ?? ""))
      .first<{ event_id: string }>()
    expect(delivery).not.toBeNull()
    const event = await env.DB.prepare(
      "SELECT type, data_json FROM webhook_events WHERE event_id = ?"
    )
      .bind(delivery?.event_id ?? "")
      .first<{ type: string; data_json: string }>()
    expect(event?.type).toBe("subscription.created")
    expect(event?.data_json).toContain('"state":"active"')
  })

  it("renews a card subscription from the saved token", async () => {
    await addSimulator()
    const product = await createProduct("Card renewal")
    const price = await createPrice(product.id, "500000")
    await start({
      productId: product,
      priceId: price,
      amount: 500_000n,
      methodKind: "card",
      at: "2026-01-01T00:00:00.000Z"
    })

    const outcome = await Effect.runPromise(runRenewal(env, subscriptionId, "2026-02-02T00:00:00.000Z"))
    expect(outcome.outcome).toBe("renewed")

    const detail = await subscriptionOf(subscriptionId)
    expect(detail.subscription.state).toBe("active")
    expect(detail.subscription.periodIndex).toBe(2)
    expect(detail.periods).toHaveLength(2)
    expect(detail.renewals.map((entry) => entry.state)).toEqual(["succeeded"])
    expect(await metadataOf(detail.renewals[0]?.paymentId ?? "")).toEqual({
      subscription_id: subscriptionId,
      subscription_renewal: "true",
      renewal_period: "2",
      product_id: product.id,
      price_id: price.id,
      subscriber_email: "shopper@example.test"
    })
  })

  it("declines a renewal into the grace, then recovers when the retry pays", async () => {
    await addSimulator()
    const product = await createProduct("Declining card")
    const price = await createPrice(product.id, "10002")
    await start({
      productId: product,
      priceId: price,
      amount: 10_002n,
      methodKind: "card",
      at: "2026-01-01T00:00:00.000Z"
    })

    const declined = await Effect.runPromise(
      runRenewal(env, subscriptionId, "2026-02-02T00:00:00.000Z")
    )
    expect(declined.outcome).toBe("declined")
    expect(declined.nextRetryAt).toBe("2026-02-03T00:00:00.000Z")

    const grace = await subscriptionOf(subscriptionId)
    expect(grace.subscription.state).toBe("past_due")
    expect(grace.subscription.graceEndsAt).toBeDefined()
    expect(grace.renewals[0]?.state).toBe("declined")

    const retry = await post("/v1/payments", {
      amount: { currency: "NGN", amount: "600" },
      paymentMethod: { _tag: "card", token: cardToken },
      confirm: true
    })
    expect(retry.status).toBe(201)
    const retried = Schema.decodeUnknownSync(
      Schema.Struct({ id: Schema.String })
    )(await retry.json())

    await Effect.runPromise(
      renewSubscription(env, subscriptionId, decodePaymentId(retried.id), "2026-02-03T00:00:00.000Z")
    )
    const recovered = await subscriptionOf(subscriptionId)
    expect(recovered.subscription.state).toBe("active")
    expect(recovered.subscription.periodIndex).toBe(2)
    expect(recovered.subscription.graceEndsAt).toBeUndefined()
  })

  it("ends a subscription when the grace period runs out", async () => {
    await addSimulator()
    const product = await createProduct("Grace expiry")
    const price = await createPrice(product.id, "10002")
    await start({
      productId: product,
      priceId: price,
      amount: 10_002n,
      methodKind: "card",
      at: "2026-01-01T00:00:00.000Z"
    })
    await Effect.runPromise(runRenewal(env, subscriptionId, "2026-02-02T00:00:00.000Z"))

    const ended = await Effect.runPromise(
      endAfterGrace(env, subscriptionId, "2026-02-10T00:00:00.000Z")
    )
    expect(ended).toBe(true)
    const detail = await subscriptionOf(subscriptionId)
    expect(detail.subscription.state).toBe("ended")

    const everything = decodePage(await (await get("/v1/subscriptions")).json())
    expect(everything.data.map((row) => row.state)).toEqual(["ended"])
    expect(decodeCounts(await (await get("/v1/subscription_counts")).json()).all).toBe(1)
    expect(decodePage(await (await get("/v1/subscriptions?state=active")).json()).data).toEqual([])
  })

  it("sends the renewal link and reactivates when the shopper pays it", async () => {
    await addSimulator()
    const product = await createProduct("Mobile renewal")
    const price = await createPrice(product.id, "700000")
    await start({
      productId: product,
      priceId: price,
      amount: 700_000n,
      methodKind: "mobile_money",
      at: "2026-01-01T00:00:00.000Z"
    })

    const swept = await Effect.runPromise(
      runSubscriptionMaintenance(env, Date.parse("2026-02-01T00:00:00.000Z"))
    )
    expect(swept.remindersSent).toBe(1)

    const mail = await Effect.runPromise(lastOutboxMail(env.DB))
    expect(mail?.body).toContain("/s/")

    const token = await tokenFor(subscriptionId)
    const view = decodeView(
      await (await SELF.fetch(`https://api.zepay.test/v1/public/subscriptions/${token}`)).json()
    )
    expect(view.subscription.state).toBe("past_due")
    expect(view.canPayRenewal).toBe(true)
    expect(view.productName).toBe("Mobile renewal")

    const renewalResponse = await SELF.fetch(
      `https://api.zepay.test/v1/public/subscriptions/${token}/renewal`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": crypto.randomUUID()
        },
        body: JSON.stringify({ requestKey: "renew-now-request" })
      }
    )
    expect(renewalResponse.status).toBe(201)
    const renewal = decodeCheckout(await renewalResponse.json())
    const session = new URL(renewal.checkoutUrl, "https://api.zepay.test").searchParams.get("session")
    const confirmed = await confirmSession(session ?? "", {
      _tag: "mobile_money",
      provider: "mtn",
      phoneNumber: "+2348012345678"
    })
    expect(confirmed.status).toBe(200)
    expect(await metadataOf(renewal.paymentId)).toEqual({
      subscription_id: subscriptionId,
      subscription_renewal: "true",
      renewal_period: "2",
      product_id: product.id,
      price_id: price.id,
      subscriber_email: "shopper@example.test"
    })

    const after = decodeView(
      await (await SELF.fetch(`https://api.zepay.test/v1/public/subscriptions/${token}`)).json()
    )
    expect(after.subscription.state).toBe("active")
    expect(after.subscription.periodIndex).toBe(2)
  })

  it("sends a renewal link on the recovery plan when mobile money cannot be charged", async () => {
    const product = await createProduct("Mobile recovery")
    const price = await createPrice(product.id, "700000")
    await start({
      productId: product,
      priceId: price,
      amount: 700_000n,
      methodKind: "mobile_money",
      at: "2025-12-10T00:00:00.000Z"
    })

    const sweeps: Array<readonly [string, number]> = []
    for (const [label, at] of [
      ["due", "2026-01-10T00:00:00.000Z"],
      ["day one", "2026-01-11T00:00:00.000Z"],
      ["day three", "2026-01-13T00:00:00.000Z"],
      ["quiet", "2026-01-14T12:00:00.000Z"],
      ["month day", "2026-01-15T08:00:00.000Z"],
      ["afterwards", "2026-01-16T12:00:00.000Z"]
    ] as const) {
      const outcome = await Effect.runPromise(runSubscriptionMaintenance(env, Date.parse(at)))
      sweeps.push([label, outcome.remindersSent])
    }
    expect(sweeps).toEqual([
      ["due", 1],
      ["day one", 1],
      ["day three", 1],
      ["quiet", 0],
      ["month day", 1],
      ["afterwards", 0]
    ])

    expect(await reminderKindsOf()).toEqual(["due", "recovery_1", "recovery_2", "recovery_3"])
  })

  it("cancels at period end and ends only after the paid period", async () => {
    const product = await createProduct("Cancelable")
    const price = await createPrice(product.id, "900000")
    await start({
      productId: product,
      priceId: price,
      amount: 900_000n,
      methodKind: "mobile_money",
      at: "2026-01-01T00:00:00.000Z"
    })

    const canceled = await post(`/v1/subscriptions/${subscriptionId}/cancel`, {})
    expect(canceled.status).toBe(200)
    const canceledBody = Schema.decodeUnknownSync(
      Schema.Struct({ state: Schema.String, currentPeriodEnd: Schema.String })
    )(await canceled.json())
    expect(canceledBody.state).toBe("canceling")
    expect(canceledBody.currentPeriodEnd).toBe("2026-02-01T00:00:00.000Z")

    await Effect.runPromise(runSubscriptionMaintenance(env, Date.parse("2026-02-02T00:00:00.000Z")))
    const ended = await subscriptionOf(subscriptionId)
    expect(ended.subscription.state).toBe("ended")
  })

  it("refuses an unsigned subscriber link", async () => {
    const response = await SELF.fetch(
      "https://api.zepay.test/v1/public/subscriptions/not-a-real-token-at-all"
    )
    await expectErrorCode(response, 401, "subscription_link_invalid")
  })
})
