import { env } from "cloudflare:workers"
import { createExecutionContext, createMessageBatch, getQueueResult, SELF } from "cloudflare:test"
import { Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { PublicCheckout, WebhookEndpointCreated, WebhookEndpointSecret } from "@zepay/api-spec"
import { Zepay, isZepayError } from "@zepay/sdk"
import type { WebhookHandler, WebhookHandlers, ZepayError } from "@zepay/sdk"
import { encodeDelivery } from "../src/webhooks/messages.ts"
import type { WebhookSender } from "../src/webhooks/outbound.ts"
import { handleQueue } from "../src/webhooks/queue.ts"
import { addSimulator, apiKey, post, resetData, seed } from "./fixtures.ts"

const origin = "https://api.zepay.test"

const zepay = new Zepay({ secretKey: apiKey, baseUrl: origin, fetch: (input, init) => SELF.fetch(input, init) })

const publicPost = (path: string, body: Readonly<Record<string, string | boolean | Readonly<Record<string, string>>>>) =>
  SELF.fetch(`${origin}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify(body)
  })

/** What the shopper does on the page a checkout opens. */
const pay = async (url: string, priceId: string): Promise<void> => {
  const page = new URL(url, origin)
  const started = await publicPost(`/v1/public/products/${page.pathname.split("/").at(-1)}/pay`, {
    priceId,
    currency: "XOF",
    consentToSaveCard: true,
    checkoutId: page.searchParams.get("checkout") ?? "",
    requestKey: crypto.randomUUID()
  })
  const { sessionId } = Schema.decodeUnknownSync(PublicCheckout)(await started.json())
  const paid = await publicPost(`/v1/public/checkout_sessions/${sessionId}/confirm`, {
    paymentMethod: { _tag: "card", token: "tok_01ARZ3NDEKTSV4RRFFQ69G5FAV" }
  })
  expect(paid.status).toBe(200)
}

const sell = (interval?: "month") =>
  zepay.products.create({ name: "Ledger", price: { amount: 5000, currency: "XOF", interval } })

const buy = async (interval?: "month") => {
  const product = await sell(interval)
  const { url } = await zepay.checkout({
    product: product.id,
    user: { id: "user_123", email: "awa@boutique.example" },
    returnTo: "https://shop.example/thanks"
  })
  await pay(url, product.prices[0]?.id ?? "")
  return product
}

const listen = async (events: ReadonlyArray<string>) => {
  const created = await post("/v1/webhook_endpoints", { url: "https://shop.example/webhooks", events })
  return Schema.decodeUnknownSync(WebhookEndpointCreated)(await created.json())
}

/** Sends every waiting delivery the way the queue does, straight into the handler. */
const deliverTo = async (handle: WebhookHandler): Promise<ReadonlyArray<number>> => {
  const statuses: Array<number> = []
  const sender: WebhookSender = async ({ url, headers, body }) => {
    const response = await handle(new Request(url, { method: "POST", headers, body }))
    statuses.push(response.status)
    return { status: response.status, body: await response.text() }
  }
  const { results } = await env.DB.prepare(
    "SELECT id FROM webhook_deliveries WHERE status = 'pending' ORDER BY created_at, rowid"
  ).all<{ id: string }>()
  const batch = createMessageBatch(
    "zepay-webhooks-out",
    results.map(({ id }) => ({ id, timestamp: new Date(), attempts: 1, body: encodeDelivery({ deliveryId: id }) }))
  )
  await handleQueue(batch, env, sender)
  await getQueueResult(batch, createExecutionContext())
  return statuses
}

beforeEach(async () => {
  await resetData()
  await seed()
  await addSimulator()
})

describe("the public SDK against this API", () => {
  it("sells, says who has access, and takes it back with a refund", async () => {
    const product = await buy()

    const access = await zepay.access("user_123")
    expect(access.has(product.id)).toBe(true)
    expect(access.products[0]).toMatchObject({ name: "Ledger", kind: "purchase" })

    const { data } = await zepay.payments.list({ state: "succeeded" })
    expect(data[0]).toMatchObject({ amount: 5000, currency: "XOF", user: { id: "user_123" }, productId: product.id })
    const id = data[0]?.id ?? ""

    const part = await zepay.payments.refund(id, { amount: 1000 }, { idempotencyKey: "refund-1" })
    const again = await zepay.payments.refund(id, { amount: 1000 }, { idempotencyKey: "refund-1" })
    expect(again.id).toBe(part.id)
    expect((await zepay.payments.get(id)).refunded).toBe(1000)

    await zepay.payments.refund(id, { amount: 4000 })
    expect((await zepay.access("user_123")).has(product.id)).toBe(false)
  })

  it("lists, reads and cancels a subscription", async () => {
    const product = await buy("month")
    const { data } = await zepay.subscriptions.list({ productId: product.id })
    const subscription = await zepay.subscriptions.get(data[0]?.id ?? "")
    expect(subscription).toMatchObject({ state: "active", productName: "Ledger", amount: 5000, interval: "month" })
    expect(subscription.payments).toHaveLength(1)

    expect((await zepay.subscriptions.cancel(subscription.id)).state).toBe("canceling")
    expect((await zepay.subscriptions.cancel(subscription.id)).state).toBe("canceling")
    expect((await zepay.access("user_123")).has(product.id)).toBe(true)
  })

  it("walks every page of products", async () => {
    await sell()
    await sell()
    await sell()
    const seen = new Set<string>()
    for await (const product of zepay.products.list({ limit: 2 })) {
      seen.add(product.id)
      expect(product.prices).toHaveLength(1)
    }
    expect(seen.size).toBe(3)
  })

  it("says what is wrong in one error", async () => {
    const failure = await zepay.checkout({ product: "prod_01ARZ3NDEKTSV4RRFFQ69G5FAV", user: { id: "user_123" } }).then(
      () => undefined,
      (error: unknown) => (isZepayError(error) ? error : undefined)
    )
    expect(failure).toMatchObject({ code: "product_not_found", status: 404 })
    expect(failure?.traceId).toBeTruthy()
  })
})

describe("the SDK's webhook handler with this API's deliveries", () => {
  it("accepts what the API signs and names the user", async () => {
    const { secret } = await listen(["payment.succeeded", "payment.refunded", "subscription.created"])
    const product = await buy()
    await buy("month")
    const bought = (await zepay.payments.list({ limit: 100 })).data.find((payment) => payment.productId === product.id)
    await zepay.payments.refund(bought?.id ?? "", { amount: 1000 })

    const seen: Array<string> = []
    const handlers: WebhookHandlers = {
      "payment.succeeded": ({ payment, user, mode }) => {
        seen.push(`paid ${payment.amount} ${payment.currency} by ${user?.id} in ${mode}`)
      },
      "payment.refunded": ({ refund, payment }) => {
        seen.push(`refunded ${refund.amount} of ${payment.amount}, ${payment.refunded} so far`)
      },
      "subscription.created": async ({ subscription, user }) => {
        seen.push(`${user?.id} pays ${subscription.amount} every ${subscription.interval}`)
      }
    }
    const statuses = await deliverTo(zepay.webhooks(handlers, { secret }))

    expect(new Set(statuses)).toEqual(new Set([200]))
    expect(seen.sort()).toEqual([
      "paid 5000 XOF by user_123 in test",
      "paid 5000 XOF by user_123 in test",
      "refunded 1000 of 5000, 1000 so far",
      "user_123 pays 5000 every month"
    ])
  })

  it("accepts the old and the new secret while one is rolled, and refuses any other", async () => {
    const { endpoint, secret: old } = await listen(["payment.succeeded"])
    const rolled = await post(`/v1/webhook_endpoints/${endpoint.id}/roll_secret`, {})
    const { secret: fresh } = Schema.decodeUnknownSync(WebhookEndpointSecret)(await rolled.json())
    const errors: Array<ZepayError> = []
    const onError = (error: ZepayError): void => {
      errors.push(error)
    }

    for (const [secret, status] of [["whsec_other", 401], [old, 200], [fresh, 200]] as const) {
      await buy()
      expect(await deliverTo(zepay.webhooks({}, { secret, onError }))).toContain(status)
    }
    expect(errors.map((error) => error.code)).toEqual(["webhook_signature_invalid"])
  })

  it("has the API send the event again when a handler fails", async () => {
    const { secret } = await listen(["payment.succeeded"])
    await buy()
    let healthy = false
    const handle = zepay.webhooks(
      { "payment.succeeded": () => (healthy ? Promise.resolve() : Promise.reject(new Error("the database is asleep"))) },
      { secret, onError: () => undefined }
    )
    expect(await deliverTo(handle)).toEqual([500])
    healthy = true
    expect(await deliverTo(handle)).toEqual([200])
    expect(await deliverTo(handle)).toEqual([])
  })
})
