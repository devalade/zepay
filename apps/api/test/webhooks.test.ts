import { env } from "cloudflare:workers"
import { createExecutionContext, createMessageBatch, getQueueResult, SELF } from "cloudflare:test"
import { Effect, DateTime, Schema } from "effect"
import { TestClock } from "effect/testing"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ConnectorAccountId, PaymentIntent, makeMoney } from "@zepay/domain"
import {
  WebhookEvent,
  adyen,
  connectorReference,
  signSimulatorWebhook,
  simulatorDefaults,
  simulatorWebhookHeader
} from "@zepay/connectors"
import { WebhookContext } from "@zepay/api-spec"
import { addSimulator, cardPayment, expectErrorCode, get, patch, post, resetData, seed } from "./fixtures.ts"
import { encodeDelivery, encodePspEvent } from "../src/webhooks/messages.ts"
import { handleQueue } from "../src/webhooks/queue.ts"
import { backoffSeconds } from "../src/webhooks/outbound.ts"
import { activeSecretsNow } from "../src/webhooks/signing.ts"
import type { OutboundRequest, WebhookSender } from "../src/webhooks/outbound.ts"

const decodePayment = (value: unknown): PaymentIntent => Schema.decodeUnknownSync(PaymentIntent)(value)

const accountId = (value: string): ConnectorAccountId =>
  Schema.decodeUnknownSync(ConnectorAccountId)(value)

const queueRun = async (
  queue: string,
  bodies: ReadonlyArray<unknown>,
  options: { readonly attempts?: number; readonly sender?: WebhookSender } = {}
) => {
  const batch = createMessageBatch(
    queue,
    bodies.map((body, index) => ({
      id: `msg_${crypto.randomUUID()}_${index}`,
      timestamp: Date.now(),
      attempts: options.attempts ?? 1,
      body
    }))
  )
  const ctx = createExecutionContext()
  await handleQueue(batch, env, options.sender)
  return getQueueResult(batch, ctx)
}

const eventTags = async (intentId: string): Promise<ReadonlyArray<string>> => {
  const rows = await env.DB.prepare("SELECT tag FROM payment_events WHERE intent_id = ? ORDER BY sequence ASC")
    .bind(intentId)
    .all<{ tag: string }>()
  return rows.results.map((row) => row.tag)
}

const deliveryRows = async () => {
  const rows = await env.DB.prepare(
    "SELECT id, endpoint_id, event_id, status, attempts, last_error, replay_of, request_key FROM webhook_deliveries ORDER BY created_at, id"
  ).all<{
    id: string
    endpoint_id: string
    event_id: string
    status: string
    attempts: number
    last_error: string | null
    replay_of: string | null
    request_key: string
  }>()
  return rows.results
}

const captureEvent = (intent: PaymentIntent, eventId: string, amount = 5000n): WebhookEvent => ({
  _tag: "payment",
  eventId,
  occurredAt: DateTime.makeUnsafe(new Date().toISOString()),
  rawType: "CAPTURE",
  reference: connectorReference(`sim_${intent.id}`),
  status: { _tag: "captured", amount: makeMoney(amount, "NGN"), rawStatus: "captured" }
})

const pendingEvent = (intent: PaymentIntent, eventId: string): WebhookEvent => ({
  _tag: "payment",
  eventId,
  occurredAt: DateTime.makeUnsafe(new Date().toISOString()),
  rawType: "AUTHORISATION",
  reference: connectorReference(`sim_${intent.id}`),
  status: { _tag: "pending", rawStatus: "pending" }
})

const signedSimulatorPost = (path: string, body: string, signature: string) =>
  SELF.fetch(`https://api.zepay.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", [simulatorWebhookHeader]: signature },
    body
  })

const hex = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")

const hmac = async (secret: string, message: string): Promise<string> => {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign"
  ])
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)))
}

const adyenAccount = async (hmacKey: string) => {
  // Connecting asks Adyen whether it accepts the key; the answer stays here.
  const provider = vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(new Response("{}")))
  const response = await post("/v1/connector_accounts", {
    connector: "adyen",
    credentials: { apiKey: "adyen-api-key", merchantAccount: "ZepayTest", hmacKey, baseUrl: "https://checkout-test.adyen.com/v71" }
  })
  provider.mockRestore()
  expect(response.status).toBe(201)
  return Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await response.json())
}

const adyenItem = (reference: string, success: "true" | "false" = "true") => ({
  pspReference: reference,
  merchantAccountCode: "ZepayTest",
  merchantReference: "pay_01ARZ3NDEKTSV4RRFFQ69G5FAV",
  amount: { currency: "NGN" as const, value: 5000 },
  eventCode: "AUTHORISATION",
  eventDate: new Date().toISOString(),
  success
})

const signedAdyenItem = (hmacKey: string, item: ReturnType<typeof adyenItem>) => {
  const signature = adyen.signAdyenNotificationItem(hmacKey, item)
  if (signature._tag === "None") {
    throw new Error("the test hmac key is not hex")
  }
  return { NotificationRequestItem: { ...item, additionalData: { hmacSignature: signature.value } } }
}

describe("inbound psp webhooks", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("accepts a signed webhook and rejects a tampered body, a wrong secret and a missing header", async () => {
    const account = await addSimulator()
    const intent = decodePayment(await (await post("/v1/payments", cardPayment())).json())
    const body = Schema.encodeSync(Schema.fromJsonString(WebhookEvent))(pendingEvent(intent, "evt_route_1"))
    const path = `/webhooks/simulator/${account.id}`

    const accepted = await signedSimulatorPost(
      path,
      body,
      signSimulatorWebhook(simulatorDefaults.webhookSecret, body)
    )
    expect(accepted.status).toBe(202)
    expect(await accepted.json()).toEqual({ received: true })

    const tampered = await signedSimulatorPost(
      path,
      body.replace("evt_route_1", "evt_route_2"),
      signSimulatorWebhook(simulatorDefaults.webhookSecret, body)
    )
    await expectErrorCode(tampered, 401, "unauthorized")

    const wrongSecret = await signedSimulatorPost(path, body, signSimulatorWebhook("not-the-secret", body))
    await expectErrorCode(wrongSecret, 401, "unauthorized")

    const missing = await SELF.fetch(`https://api.zepay.test${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body
    })
    await expectErrorCode(missing, 401, "unauthorized")
  })

  it("answers an unknown account or a mismatched connector with the same 401", async () => {
    const account = await addSimulator()
    const body = JSON.stringify({ any: "payload" })
    const unknown = await signedSimulatorPost(
      "/webhooks/simulator/ca_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      body,
      signSimulatorWebhook(simulatorDefaults.webhookSecret, body)
    )
    await expectErrorCode(unknown, 401, "unauthorized")
    const mismatched = await signedSimulatorPost(
      `/webhooks/stripe/${account.id}`,
      body,
      signSimulatorWebhook(simulatorDefaults.webhookSecret, body)
    )
    await expectErrorCode(mismatched, 401, "unauthorized")
  })

  it("acknowledges a payload it does not model with 200 instead of making the provider retry", async () => {
    const account = await addSimulator()
    const body = JSON.stringify({ hello: "unmodelled" })
    const response = await signedSimulatorPost(
      `/webhooks/simulator/${account.id}`,
      body,
      signSimulatorWebhook(simulatorDefaults.webhookSecret, body)
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ received: true })
  })

  it("splits a batched Adyen notification and accepts every item", async () => {
    const hmacKey = "00112233445566778899aabbccddeeff"
    const account = await adyenAccount(hmacKey)
    const body = JSON.stringify({
      live: "false",
      notificationItems: [
        signedAdyenItem(hmacKey, adyenItem("PSP0000000001")),
        signedAdyenItem(hmacKey, adyenItem("PSP0000000002", "false"))
      ]
    })
    const response = await SELF.fetch(`https://api.zepay.test/webhooks/adyen/${account.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body
    })
    expect(response.status).toBe(202)
  })

  it("applies an inbound capture once and treats a redelivery as a no-op", async () => {
    const account = await addSimulator()
    const created = await post("/v1/payments", { ...cardPayment(), captureMode: "manual" })
    const intent = decodePayment(await created.json())
    expect(intent.state).toBe("requires_capture")
    expect(await eventTags(intent.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "payment_authorized"
    ])

    const message = encodePspEvent({
      connectorAccountId: accountId(account.id),
      connector: "simulator",
      event: captureEvent(intent, "evt_capture_once")
    })

    const first = await queueRun("zepay-psp-events", [message])
    expect(first.retryMessages).toEqual([])
    expect(await eventTags(intent.id)).toContain("payment_captured")

    const redelivered = await queueRun("zepay-psp-events", [message])
    expect(redelivered.retryMessages).toEqual([])
    expect((await eventTags(intent.id)).filter((tag) => tag === "payment_captured")).toHaveLength(1)
  })

  it("acknowledges an event whose reference no payment carries", async () => {
    const account = await addSimulator()
    const intent = decodePayment(await (await post("/v1/payments", cardPayment())).json())
    const message = encodePspEvent({
      connectorAccountId: accountId(account.id),
      connector: "simulator",
      event: {
        ...captureEvent(intent, "evt_unknown_reference"),
        reference: connectorReference("sim_pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
      }
    })
    const result = await queueRun("zepay-psp-events", [message])
    expect(result.retryMessages).toEqual([])
  })
})

const endpoint = async (events: ReadonlyArray<string> = ["payment.succeeded"]) => {
  const response = await post("/v1/webhook_endpoints", {
    url: "https://merchant.example/hooks/zepay",
    events
  })
  expect(response.status).toBe(201)
  return Schema.decodeUnknownSync(Schema.Struct({ endpoint: Schema.Struct({ id: Schema.String }), secret: Schema.String }))(
    await response.json()
  )
}

const failingSender: WebhookSender = async () => ({ status: 500, body: "boom" })

const okSender: WebhookSender = async () => ({ status: 204, body: "" })

const sentFor = async (events: ReadonlyArray<string>, act: () => Promise<void>) => {
  const created = await endpoint(events)
  await addSimulator()
  await act()
  const sent: Array<OutboundRequest> = []
  const sender: WebhookSender = async (request) => {
    sent.push(request)
    return { status: 204, body: "" }
  }
  const rows = (await deliveryRows()).filter((row) => row.endpoint_id === created.endpoint.id)
  await queueRun("zepay-webhooks-out", rows.map((row) => encodeDelivery({ deliveryId: row.id })), { sender })
  return sent.map((request) => Schema.decodeUnknownSync(WebhookContext)(JSON.parse(request.body)))
}

describe("outbound merchant webhooks", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("signs and logs a delivery for a subscribed endpoint", async () => {
    const created = await endpoint()
    await addSimulator()
    const intent = decodePayment(await (await post("/v1/payments", cardPayment())).json())
    expect(intent.state).toBe("succeeded")

    const rows = (await deliveryRows()).filter((row) => row.endpoint_id === created.endpoint.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.status).toBe("pending")

    const sent: Array<OutboundRequest> = []
    const sender: WebhookSender = async (request) => {
      sent.push(request)
      return { status: 204, body: "" }
    }
    const result = await queueRun("zepay-webhooks-out", [encodeDelivery({ deliveryId: rows[0]?.id ?? "" })], { sender })
    expect(result.retryMessages).toEqual([])

    const request = sent[0]
    expect(request?.url).toBe("https://merchant.example/hooks/zepay")
    const header = request?.headers["zepay-signature"] ?? ""
    const timestamp = header.slice(2, header.indexOf(","))
    const body = request?.body ?? ""
    expect(header).toBe(`t=${timestamp},v1=${await hmac(created.secret, `${timestamp}.${body}`)}`)
    const payload = Schema.decodeUnknownSync(
      Schema.Struct({ id: Schema.String, type: Schema.String, data: Schema.Struct({ _tag: Schema.String }) })
    )(JSON.parse(body))
    expect(payload.id).toBe(rows[0]?.event_id)
    expect(payload.type).toBe("payment.succeeded")
    expect(payload.data._tag).toBe("payment_captured")

    const settled = (await deliveryRows()).find((row) => row.id === rows[0]?.id)
    expect(settled?.status).toBe("succeeded")
    expect(settled?.attempts).toBe(1)
  })

  it("says who paid, for what and in which mode beside the event", async () => {
    const [context] = await sentFor(["payment.succeeded"], async () => {
      await post("/v1/payments", {
        ...cardPayment(),
        metadata: { user_id: "user-7", subscriber_email: "ada@example.com" }
      })
    })

    expect(context?.user).toEqual({ id: "user-7", email: "ada@example.com" })
    expect(context?.mode).toBe("test")
    expect(context?.payment?.state).toBe("succeeded")
    expect(context?.error).toBeUndefined()
  })

  it("leaves the user out when the merchant's app never named one", async () => {
    const [context] = await sentFor(["payment.succeeded"], async () => {
      await post("/v1/payments", cardPayment())
    })

    expect(context?.payment?.state).toBe("succeeded")
    expect(context?.user).toBeUndefined()
  })

  it("says why a payment failed", async () => {
    const [context] = await sentFor(["payment.failed"], async () => {
      await post("/v1/payments", cardPayment("10002"))
    })

    expect(context?.payment?.state).toBe("failed")
    expect(context?.error?.code).toBe("payment_declined")
    expect(context?.error?.decline_code).toBe("insufficient_funds")
  })

  it("backs off a failing endpoint and leaves the delivery failed once the dead-letter queue runs", async () => {
    const created = await endpoint()
    await addSimulator()
    await post("/v1/payments", cardPayment())
    const row = (await deliveryRows()).find((entry) => entry.endpoint_id === created.endpoint.id)
    expect(row).toBeDefined()
    const message = encodeDelivery({ deliveryId: row?.id ?? "" })

    for (const attempt of [1, 2, 3]) {
      const result = await queueRun("zepay-webhooks-out", [message], { attempts: attempt, sender: failingSender })
      // The pool harness reports that a message was retried, not the delay it
      // carried; the delay schedule is asserted directly below.
      expect(result.retryMessages).toHaveLength(1)
    }
    expect([1, 2, 3, 4, 5, 6, 7].map(backoffSeconds)).toEqual([5, 10, 20, 40, 80, 160, 300])

    const afterRetries = (await deliveryRows()).find((entry) => entry.id === row?.id)
    expect(afterRetries?.status).toBe("pending")
    expect(afterRetries?.last_error).toContain("500")

    const dead = await queueRun("zepay-webhooks-dlq", [message])
    expect(dead.retryMessages).toEqual([])
    const failed = (await deliveryRows()).find((entry) => entry.id === row?.id)
    expect(failed?.status).toBe("failed")
    expect(failed?.attempts).toBe(5)
  })

  it("replays a stored delivery as a new row and is idempotent per request key", async () => {
    const created = await endpoint()
    await addSimulator()
    await post("/v1/payments", cardPayment())
    const original = (await deliveryRows()).find((row) => row.endpoint_id === created.endpoint.id)
    expect(original).toBeDefined()

    const replay = (key: string) =>
      SELF.fetch(`https://api.zepay.test/v1/webhook_deliveries/${original?.id}/replay`, {
        method: "POST",
        headers: { authorization: `Bearer sk_test_0123456789abcdef0123456789abcdef0123456789abcdef`, "idempotency-key": key }
      })

    const first = await replay("replay-key-1")
    expect(first.status).toBe(200)
    const firstBody = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String, status: Schema.String }))(
      await first.json()
    )
    expect(firstBody.status).toBe("pending")
    expect(firstBody.id).not.toBe(original?.id)

    const again = await replay("replay-key-1")
    const againBody = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await again.json())
    expect(againBody.id).toBe(firstBody.id)

    const other = await replay("replay-key-2")
    const otherBody = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await other.json())
    expect(otherBody.id).not.toBe(firstBody.id)

    const rows = (await deliveryRows()).filter((row) => row.endpoint_id === created.endpoint.id)
    expect(rows).toHaveLength(3)
    expect(rows.filter((row) => row.replay_of === original?.id)).toHaveLength(2)
  })
})



const decodeDelivery = (value: unknown) =>
  Schema.decodeUnknownSync(
    Schema.Struct({
      id: Schema.String,
      eventType: Schema.String,
      status: Schema.String,
      attempts: Schema.Int,
      lastStatusCode: Schema.optionalKey(Schema.Int)
    })
  )(value)

const endpointRow = async (id: string) => {
  const row = await env.DB.prepare(
    "SELECT secret, previous_secret, previous_secret_expires_at FROM webhook_endpoints WHERE id = ?"
  )
    .bind(id)
    .first<{
      secret: string
      previous_secret: string | null
      previous_secret_expires_at: string | null
    }>()
  if (row === null) {
    throw new Error("the endpoint row is missing")
  }
  return row
}

describe("webhook console", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("patches events and a disabled endpoint stops receiving deliveries", async () => {
    const created = await endpoint(["payment.succeeded"])

    const changed = await patch(`/v1/webhook_endpoints/${created.endpoint.id}`, {
      events: ["payment.failed"]
    })
    expect(changed.status).toBe(200)
    const rebuilt = Schema.decodeUnknownSync(
      Schema.Struct({ id: Schema.String, status: Schema.String, events: Schema.Array(Schema.String) })
    )(await changed.json())
    expect(rebuilt.id).toBe(created.endpoint.id)
    expect(rebuilt.events).toEqual(["payment.failed"])

    const shown = await get(`/v1/webhook_endpoints/${created.endpoint.id}`)
    expect(shown.status).toBe(200)
    const body = Schema.decodeUnknownSync(
      Schema.Struct({
        events: Schema.Array(Schema.String),
        status: Schema.String,
        secret: Schema.String
      })
    )(await shown.json())
    expect(body.events).toEqual(["payment.failed"])
    expect(body.secret).toBe(created.secret)

    await addSimulator()
    await post("/v1/payments", cardPayment())
    expect((await deliveryRows()).filter((row) => row.endpoint_id === created.endpoint.id)).toHaveLength(0)

    await patch(`/v1/webhook_endpoints/${created.endpoint.id}`, {
      events: ["payment.succeeded"],
      enabled: false
    })
    await post("/v1/payments", cardPayment())
    expect((await deliveryRows()).filter((row) => row.endpoint_id === created.endpoint.id)).toHaveLength(0)
  })

  it("rolls the secret, signs with both for 24 hours, then drops the old one by Clock", async () => {
    const created = await endpoint(["payment.succeeded"])
    const rolled = await post(`/v1/webhook_endpoints/${created.endpoint.id}/roll_secret`, {})
    expect(rolled.status).toBe(200)
    const rolledBody = Schema.decodeUnknownSync(Schema.Struct({ secret: Schema.String }))(await rolled.json())
    expect(rolledBody.secret).not.toBe(created.secret)

    const row = await endpointRow(created.endpoint.id)
    expect(row.secret).toBe(rolledBody.secret)
    expect(row.previous_secret).toBe(created.secret)
    expect(row.previous_secret_expires_at).not.toBeNull()

    await addSimulator()
    await post("/v1/payments", cardPayment())
    const delivery = (await deliveryRows()).find((entry) => entry.endpoint_id === created.endpoint.id)
    expect(delivery).toBeDefined()

    const sent: Array<OutboundRequest> = []
    const sender: WebhookSender = async (request) => {
      sent.push(request)
      return { status: 204, body: "" }
    }
    await queueRun("zepay-webhooks-out", [encodeDelivery({ deliveryId: delivery?.id ?? "" })], { sender })
    const request = sent[0]
    const header = request?.headers["zepay-signature"] ?? ""
    const [timestampPart, ...signatureParts] = header.split(",")
    const timestamp = (timestampPart ?? "").slice(2)
    const body = request?.body ?? ""
    expect(signatureParts).toHaveLength(2)
    const signatures = signatureParts.map((part) => part.slice(3))
    expect(signatures).toContain(await hmac(rolledBody.secret, `${timestamp}.${body}`))
    expect(signatures).toContain(await hmac(created.secret, `${timestamp}.${body}`))

    const expires = Date.parse(row.previous_secret_expires_at ?? "")
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.setTime(expires - 1)
        const during = yield* activeSecretsNow({
          secret: row.secret,
          previous_secret: row.previous_secret,
          previous_secret_expires_at: row.previous_secret_expires_at
        })
        yield* TestClock.setTime(expires + 1)
        const after = yield* activeSecretsNow({
          secret: row.secret,
          previous_secret: row.previous_secret,
          previous_secret_expires_at: row.previous_secret_expires_at
        })
        return { during, after }
      }).pipe(Effect.provide(TestClock.layer()))
    )
    expect(result.during).toEqual([row.secret, row.previous_secret])
    expect(result.after).toEqual([row.secret])
  })

  it("sends a signed webhook.test event through the normal delivery path", async () => {
    const created = await endpoint(["payment.succeeded"])
    const response = await post(`/v1/webhook_endpoints/${created.endpoint.id}/test`, {})
    expect(response.status).toBe(200)
    const delivery = decodeDelivery(await response.json())
    expect(delivery.eventType).toBe("webhook.test")
    expect(delivery.status).toBe("pending")
    expect(delivery.attempts).toBe(0)

    const sent: Array<OutboundRequest> = []
    const sender: WebhookSender = async (request) => {
      sent.push(request)
      return { status: 204, body: "" }
    }
    const result = await queueRun("zepay-webhooks-out", [encodeDelivery({ deliveryId: delivery.id })], { sender })
    expect(result.retryMessages).toEqual([])

    const request = sent[0]
    expect(request?.headers["x-zepay-event"]).toBe("webhook.test")
    const header = request?.headers["zepay-signature"] ?? ""
    const timestamp = header.slice(2, header.indexOf(","))
    const body = request?.body ?? ""
    expect(header).toBe(`t=${timestamp},v1=${await hmac(created.secret, `${timestamp}.${body}`)}`)
    const payload = Schema.decodeUnknownSync(
      Schema.Struct({ type: Schema.String, data: Schema.Struct({ endpointId: Schema.String }) })
    )(JSON.parse(body))
    expect(payload.type).toBe("webhook.test")
    expect(payload.data.endpointId).toBe(created.endpoint.id)

    const row = (await deliveryRows()).find((entry) => entry.id === delivery.id)
    expect(row?.status).toBe("succeeded")
    expect(row?.attempts).toBe(1)
  })

  it("lists an endpoint's deliveries newest first", async () => {
    const created = await endpoint(["payment.succeeded"])
    const first = decodeDelivery(await (await post(`/v1/webhook_endpoints/${created.endpoint.id}/test`, {})).json())
    const second = decodeDelivery(await (await post(`/v1/webhook_endpoints/${created.endpoint.id}/test`, {})).json())
    const third = decodeDelivery(await (await post(`/v1/webhook_endpoints/${created.endpoint.id}/test`, {})).json())

    const response = await get(`/v1/webhook_endpoints/${created.endpoint.id}/deliveries`)
    expect(response.status).toBe(200)
    const page = Schema.decodeUnknownSync(
      Schema.Struct({ data: Schema.Array(Schema.Struct({ id: Schema.String })), hasMore: Schema.Boolean })
    )(await response.json())
    expect(page.data.map((entry) => entry.id)).toEqual([third.id, second.id, first.id])
  })

  it("refuses to replay a delivery that already succeeded", async () => {
    const created = await endpoint(["payment.succeeded"])
    await addSimulator()
    await post("/v1/payments", cardPayment())
    const row = (await deliveryRows()).find((entry) => entry.endpoint_id === created.endpoint.id)
    expect(row).toBeDefined()
    await queueRun("zepay-webhooks-out", [encodeDelivery({ deliveryId: row?.id ?? "" })], { sender: okSender })
    expect((await deliveryRows()).find((entry) => entry.id === row?.id)?.status).toBe("succeeded")

    const response = await post(`/v1/webhook_deliveries/${row?.id}/replay`, {})
    await expectErrorCode(response, 409, "webhook_delivery_not_replayable")
  })
})

describe("webhook endpoint addresses", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  const Created = Schema.Struct({ endpoint: Schema.Struct({ id: Schema.String, url: Schema.String }) })
  const events = ["payment.succeeded"]

  it("refuses a bad address on create and update, and stores a good one trimmed", async () => {
    const refused = await post("/v1/webhook_endpoints", { url: "https:shop", events })
    await expectErrorCode(refused, 422, "validation_failed")

    const response = await post("/v1/webhook_endpoints", { url: "  https://shop.example/hooks ", events })
    expect(response.status).toBe(201)
    const { endpoint } = Schema.decodeUnknownSync(Created)(await response.json())
    expect(endpoint.url).toBe("https://shop.example/hooks")

    const update = await patch(`/v1/webhook_endpoints/${endpoint.id}`, { url: "javascript:alert(1)" })
    await expectErrorCode(update, 422, "validation_failed")
  })

  it("still disables an old endpoint whose stored address is bad", async () => {
    const response = await post("/v1/webhook_endpoints", { url: "https://shop.example/hooks", events })
    const { endpoint } = Schema.decodeUnknownSync(Created)(await response.json())
    await env.DB.prepare("UPDATE webhook_endpoints SET url = 'not a link' WHERE id = ?").bind(endpoint.id).run()

    const disabled = await patch(`/v1/webhook_endpoints/${endpoint.id}`, { enabled: false })
    expect(disabled.status).toBe(200)
  })
})
