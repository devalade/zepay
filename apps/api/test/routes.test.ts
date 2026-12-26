import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { DateTime, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import {
  ConnectorAccount,
  MerchantProfile,
  PspWebhookAcknowledgement,
  RoutingSimulation,
  WebhookDelivery,
  WebhookEndpointCreated,
  WebhookEndpointPage
} from "@zepay/api-spec"
import { connectorReference, simulatorDefaults, simulatorWebhookRequest } from "@zepay/connectors"
import type { WebhookEvent } from "@zepay/connectors"
import { PaymentEvent, PaymentIntent } from "@zepay/domain"
import {
  addSimulator,
  authHeaders,
  cardPayment,
  expectErrorBody,
  expectErrorCode,
  get,
  merchantId,
  otherMerchantId,
  post,
  postWithKey,
  put,
  resetData,
  seed,
  seedMerchant
} from "./fixtures.ts"

const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, value: unknown): S["Type"] =>
  Schema.decodeUnknownSync(schema)(value)

const patch = (path: string, body: unknown): Promise<Response> =>
  SELF.fetch(`https://api.zepay.test${path}`, { method: "PATCH", headers: authHeaders(), body: JSON.stringify(body) })

const EventPage = Schema.Struct({ data: Schema.Array(PaymentEvent), hasMore: Schema.Boolean })
const ConnectorTestResult = Schema.Struct({
  ok: Schema.Boolean,
  checked: Schema.Boolean,
  connector: Schema.String,
  latencyMs: Schema.Int
})

describe("routes", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("reports the merchant behind the key and the key's mode", async () => {
    const profile = decode(MerchantProfile, await (await get("/v1/merchant")).json())
    expect(profile).toEqual({ id: merchantId, name: "Merchant 5FAV", named: true, country: "NG", mode: "test", live: false })

    const liveKey = "sk_live_0123456789abcdef0123456789abcdef0123456789abcdef"
    await seedMerchant(otherMerchantId, liveKey, "live")
    const live = decode(MerchantProfile, await (await get("/v1/merchant", liveKey)).json())
    expect(live).toEqual({ id: otherMerchantId, name: "Merchant 5FBW", named: true, country: "NG", mode: "live", live: true })
  })

  it("refuses the merchant read without a secret key", async () => {
    await expectErrorCode(await SELF.fetch("https://api.zepay.test/v1/merchant"), 401, "unauthorized")
  })

  it("confirms a payment the caller created without confirming", async () => {
    await addSimulator()
    const created = decode(
      PaymentIntent,
      await (await post("/v1/payments", { ...cardPayment("2000"), captureMode: "manual", confirm: false })).json()
    )
    expect(created.state).toBe("requires_confirmation")

    const confirmed = await post(`/v1/payments/${created.id}/confirm`, {})
    expect(confirmed.status).toBe(200)
    expect(decode(PaymentIntent, await confirmed.json()).state).toBe("requires_capture")
  })

  it("cancels a held authorization", async () => {
    await addSimulator()
    const created = decode(
      PaymentIntent,
      await (await post("/v1/payments", { ...cardPayment("2000"), captureMode: "manual" })).json()
    )
    const canceled = await post(`/v1/payments/${created.id}/cancel`, { reason: "customer asked" })
    expect(canceled.status).toBe(200)
    const payment = decode(PaymentIntent, await canceled.json())
    expect(payment.state).toBe("canceled")
    expect(payment.attempts).toHaveLength(1)
  })

  it("updates a connector account and says its keys pass when tested", async () => {
    const account = await addSimulator()
    const updated = await patch(`/v1/connector_accounts/${account.id}`, { label: "primary", status: "disabled" })
    expect(updated.status).toBe(200)
    const body = decode(ConnectorAccount, await updated.json())
    expect(body).toMatchObject({ id: account.id, label: "primary", status: "disabled" })

    const tested = await post(`/v1/connector_accounts/${account.id}/test`, {})
    expect(tested.status).toBe(200)
    expect(decode(ConnectorTestResult, await tested.json())).toMatchObject({
      ok: true,
      checked: true,
      connector: "simulator"
    })
  })

  it("answers an unknown connector account with the fixed validation body", async () => {
    await expectErrorBody(await patch("/v1/connector_accounts/ca_01ARZ3NDEKTSV4RRFFQ69G5FAV", { label: "x" }), {
      status: 422,
      type: "ValidationFailed",
      code: "validation_failed",
      message: "Validation failed: id connector account was not found.",
      retryable: false
    })
  })

  it("simulates routing over the enabled accounts", async () => {
    const account = await addSimulator()
    const simulated = await post("/v1/routing/simulate", {
      amount: { currency: "NGN", amount: "5000" },
      currency: "NGN",
      method: "card",
      sampleSize: 8
    })
    expect(simulated.status).toBe(200)
    const body = decode(RoutingSimulation, await simulated.json())
    expect(body.sampleSize).toBe(8)
    expect(body.results).toEqual([{ connectorAccountId: account.id, selections: 8, share: 1 }])
  })

  it("creates and lists webhook endpoints", async () => {
    const created = await post("/v1/webhook_endpoints", {
      url: "https://merchant.test/hooks",
      events: ["payment.succeeded"]
    })
    expect(created.status).toBe(201)
    const body = decode(WebhookEndpointCreated, await created.json())
    expect(body.endpoint).toMatchObject({ url: "https://merchant.test/hooks", status: "enabled" })
    expect(body.secret.startsWith("whsec_")).toBe(true)

    const listed = await get("/v1/webhook_endpoints")
    expect(listed.status).toBe(200)
    const page = decode(WebhookEndpointPage, await listed.json())
    expect(page.data.map((entry) => entry.id)).toEqual([body.endpoint.id])
    expect(page.hasMore).toBe(false)
  })

  it("lists the merchant's events", async () => {
    await addSimulator()
    const created = decode(PaymentIntent, await (await post("/v1/payments", cardPayment("1500"))).json())
    const listed = await get("/v1/events?limit=2")
    expect(listed.status).toBe(200)
    const page = decode(EventPage, await listed.json())
    expect(page.data).toHaveLength(2)
    expect(page.hasMore).toBe(true)
    expect(page.data.every((event) => event.intentId === created.id)).toBe(true)
  })

  it("replays a failed delivery as a new pending row that points at the original", async () => {
    await env.DB.prepare(
      `INSERT INTO webhook_endpoints (id, merchant_id, url, description, events_json, status, secret, created_at)
       VALUES ('whk_01ARZ3NDEKTSV4RRFFQ69G5FAV', 'mer_01ARZ3NDEKTSV4RRFFQ69G5FAV', 'https://merchant.test/hooks', NULL, '["payment.succeeded"]', 'enabled', 'whsec_x', '2026-01-01T00:00:00.000Z')`
    ).run()
    await env.DB.prepare(
      `INSERT INTO webhook_deliveries (id, merchant_id, endpoint_id, event_id, status, attempts, last_error, created_at, updated_at)
       VALUES ('whd_01ARZ3NDEKTSV4RRFFQ69G5FAV', 'mer_01ARZ3NDEKTSV4RRFFQ69G5FAV', 'whk_01ARZ3NDEKTSV4RRFFQ69G5FAV', 'evt_01ARZ3NDEKTSV4RRFFQ69G5FAV', 'failed', 2, 'timeout', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
    ).run()

    const replayKey = "replay-of-a-failed-delivery"
    const replayed = await postWithKey("/v1/webhook_deliveries/whd_01ARZ3NDEKTSV4RRFFQ69G5FAV/replay", {}, replayKey)
    expect(replayed.status).toBe(200)
    const delivery = decode(WebhookDelivery, await replayed.json())
    expect(delivery.id).not.toBe("whd_01ARZ3NDEKTSV4RRFFQ69G5FAV")
    expect(delivery).toMatchObject({
      endpointId: "whk_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      eventId: "evt_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      status: "pending",
      attempts: 0
    })
    expect("lastError" in delivery).toBe(false)

    const rows = await env.DB.prepare(
      "SELECT id, status, attempts, replay_of, request_key FROM webhook_deliveries ORDER BY id"
    ).all<{
      id: string
      status: string
      attempts: number
      replay_of: string | null
      request_key: string
    }>()
    expect(rows.results).toHaveLength(2)
    expect(rows.results.find((row) => row.id === delivery.id)).toMatchObject({
      status: "pending",
      attempts: 0,
      replay_of: "whd_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      request_key: replayKey
    })
    expect(rows.results.find((row) => row.id === "whd_01ARZ3NDEKTSV4RRFFQ69G5FAV")).toMatchObject({
      status: "failed",
      attempts: 2,
      replay_of: null
    })
  })

  it("answers an unknown delivery with the tagged not-found body", async () => {
    await expectErrorBody(await post("/v1/webhook_deliveries/whd_missing/replay", {}), {
      status: 404,
      type: "WebhookDeliveryNotFound",
      code: "webhook_delivery_not_found",
      message: "The webhook delivery whd_missing was not found.",
      retryable: false
    })
  })

  it("refuses to tokenize until the vault route exists", async () => {
    await expectErrorBody(
      await post("/v1/tokens", { card: { number: "4242424242424242", expMonth: 1, expYear: 2030, cvc: "123" } }),
      {
        status: 401,
        type: "Unauthorized",
        code: "unauthorized",
        message: "The API key is missing or invalid.",
        retryable: false
      }
    )
  })

  it("accepts a signed PSP webhook and refuses a body that is not JSON", async () => {
    const account = await addSimulator()
    const event: WebhookEvent = {
      _tag: "payment",
      eventId: "evt_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      occurredAt: DateTime.makeUnsafe(new Date().toISOString()),
      rawType: "AUTHORISATION",
      reference: connectorReference("sim_psp_webhook"),
      status: { _tag: "pending", rawStatus: "pending" }
    }
    const signed = simulatorWebhookRequest(simulatorDefaults.webhookSecret, event)
    const url = `https://api.zepay.test/webhooks/simulator/${account.id}`

    const accepted = await SELF.fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...signed.headers },
      body: signed.rawBody
    })
    expect(accepted.status).toBe(202)
    expect(decode(PspWebhookAcknowledgement, await accepted.json())).toEqual({ received: true })

    // The endpoint declares its body as text with the JSON content type, so the
    // HTTP layer refuses anything else before the signature is even read.
    const wrongType = await SELF.fetch(url, {
      method: "POST",
      headers: { "content-type": "text/plain", ...signed.headers },
      body: signed.rawBody
    })
    expect(wrongType.status).toBe(415)
  })

  it("rejects unknown fields on the routing document", async () => {
    await expectErrorBody(
      await put("/v1/routing", { maxAttempts: 3, extra: true }),
      {
        status: 422,
        type: "ValidationFailed",
        code: "validation_failed",
        message: "Validation failed: payload request did not decode.",
        retryable: false
      }
    )
  })

  it("has no routing rule or split endpoints left", async () => {
    const legacy = [
      await get("/v1/routing/rules"),
      await post("/v1/routing/rules", { id: "ngn", when: {}, accounts: [] }),
      await get("/v1/routing/splits"),
      await put("/v1/routing/splits", { weights: [] })
    ]

    for (const response of legacy) {
      expect(response.status).toBe(404)
    }
  })
})
