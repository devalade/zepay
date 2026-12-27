import { env } from "cloudflare:workers"
import { Effect, Option, Schema } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PaymentEvent, PaymentIntent } from "@zepay/domain"
import { fold } from "@zepay/core"
import worker from "../src/index.ts"
import { faultRecord } from "../src/telemetry/errors.ts"
import { readPaymentRecords } from "../src/telemetry/payments.ts"
import { framesOf, scrub } from "../src/telemetry/scrub.ts"
import { headersOf, payloadOf } from "../src/telemetry/send.ts"
import { addSimulator, apiKey, cardPayment, merchantId, post, preferAccount, resetData, seed } from "./fixtures.ts"

const address = "https://logs.example.test/otlp"
const watched = { ...env, OTEL_EXPORTER_OTLP_ENDPOINT: address, OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Bearer%20abc" }

const decodeEvent = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.toCodecJson(PaymentEvent)))

/** What Zepay would send about a payment it has just handled. */
const recordsAbout = async (paymentId: string) => {
  const rows = await env.DB.prepare("SELECT event_json FROM payment_events WHERE intent_id = ? ORDER BY sequence")
    .bind(paymentId)
    .all<{ event_json: string }>()
  const events = rows.results.map((row) => decodeEvent(row.event_json))
  const payment = Option.getOrThrow(fold(events))
  return Effect.runPromise(
    readPaymentRecords(env.DB, Option.none(), payment, events, { mode: "test", country: "BJ", durationMs: 1200 })
  )
}

const secrets = {
  phone: "+2290197123456",
  email: "adjoa.mensah@example.com",
  name: "Adjoa Mensah",
  note: "Deliver to the blue gate"
}

describe("what leaves for the log service", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("tells how a payment went and nothing about who paid", async () => {
    await addSimulator()
    const response = await post("/v1/payments", {
      amount: { currency: "XOF", amount: "5000" },
      paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: secrets.phone },
      description: secrets.note,
      metadata: { email: secrets.email, customer_name: secrets.name },
      confirm: true
    })
    const payment = Schema.decodeUnknownSync(PaymentIntent)(await response.json())
    const records = await recordsAbout(payment.id)
    expect(records.map((record) => record.event)).toContain("payment.created")
    expect(records[0]?.attributes).toMatchObject({
      "zepay.merchant_id": merchantId,
      "zepay.provider": "simulator",
      "zepay.method": "mobile_money",
      "zepay.network": "mtn",
      "zepay.country": "BJ",
      "zepay.duration_ms": 1200
    })
    const sent = JSON.stringify(payloadOf(records, 1))
    for (const secret of [...Object.values(secrets), "97123456"]) {
      expect(sent).not.toContain(secret)
    }
  })

  it("never sends a card token, and marks a seller's first payment", async () => {
    await addSimulator()
    const response = await post("/v1/payments", cardPayment())
    const payment = Schema.decodeUnknownSync(PaymentIntent)(await response.json())
    const records = await recordsAbout(payment.id)
    expect(records.map((record) => record.event)).toEqual([
      "payment.created",
      "payment.paid",
      "seller.first_test_payment"
    ])
    expect(JSON.stringify(records)).not.toContain("tok_")
  })

  it("says which provider failed and where the payment went", async () => {
    const down = await addSimulator({ failureRate: "1" })
    const up = await addSimulator()
    await preferAccount(down.id)
    const response = await post("/v1/payments", cardPayment())
    const payment = Schema.decodeUnknownSync(PaymentIntent)(await response.json())
    expect(payment.attempts.map((attempt) => attempt.connectorAccountId)).toEqual([down.id, up.id])
    const records = await recordsAbout(payment.id)
    const moved = records.filter((record) => record.event === "payment.moved")
    expect(moved).toHaveLength(1)
    expect(moved[0]?.attributes["zepay.error_code"]).toBe("connector_unavailable")
    expect(moved[0]?.body).toBe(
      "Payment moved from simulator to simulator"
    )
  })

  it("hides what a person typed when an error repeats it", () => {
    const record = faultRecord({
      source: "api",
      name: "TypeError",
      message: `no wallet ${secrets.phone} for ${secrets.email}, got "${secrets.name}", key ${apiKey}, card 4242 4242 4242 4242`,
      stack: `TypeError: ${secrets.email}\n    at pay (https://zepay.test/s/secret-link-token:3:4)\n    at x (index.js?key=abc:1:2)`
    })
    const text = JSON.stringify(record)
    for (const secret of [secrets.phone, secrets.email, secrets.name, apiKey, "4242", "secret-link-token", "key=abc"]) {
      expect(text).not.toContain(secret)
    }
    expect(record.attributes["exception.stacktrace"]).toContain("at pay")
  })

  it("keeps the words that explain an error", () => {
    expect(scrub("D1 operation failed: payments.list: no such column: state")).toBe(
      "D1 operation failed: payments.list: no such column: state"
    )
    expect(framesOf("Error: x\n    at a (index.js:10:5)")).toBe("at a (index.js:10:5)")
  })

  it("reads the key the way every OpenTelemetry tool does", () => {
    expect(headersOf("x-loglane-token=lli_1, x-loglane-dataset=prod")).toEqual({
      "x-loglane-token": "lli_1",
      "x-loglane-dataset": "prod"
    })
    expect(headersOf("Authorization=Bearer%20abc==")).toEqual({ Authorization: "Bearer abc==" })
    expect(headersOf("")).toEqual({})
  })
})

const report = (origin: string, bindings: Env) =>
  worker.fetch(
    new Request("https://zepay.test/v1/public/page_errors", {
      method: "POST",
      headers: { origin, "content-length": "120" },
      body: JSON.stringify({ page: "checkout", name: "TypeError", message: "x is not a function" })
    }),
    bindings
  )

describe("errors from Zepay's own pages", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("go to the log service, with its key added on the server", async () => {
    const sent = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }))
    expect((await report("https://zepay.test", watched)).status).toBe(204)
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    const [url, init] = sent.mock.calls[0] ?? []
    expect(url).toBe(`${address}/v1/logs`)
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer abc")
    expect(init?.body).toContain("TypeError in checkout: x is not a function")
  })

  it("are dropped from another site, or when no log service is set", async () => {
    const sent = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }))
    expect((await report("https://elsewhere.test", watched)).status).toBe(204)
    expect((await report("https://zepay.test", env)).status).toBe(204)
    expect(sent).not.toHaveBeenCalled()
  })

  it("cost nothing when the log service is down", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("down"))
    expect((await report("https://zepay.test", watched)).status).toBe(204)
  })
})

const openScreen = (origin: string, screen: string, bindings: Env, arrival = {}) =>
  worker.fetch(
    new Request("https://zepay.test/v1/public/screens", {
      method: "POST",
      headers: { origin, "content-length": "120", "cf-ipcountry": "BJ" },
      body: JSON.stringify({ place: "console", screen, visit: "0b0e7a526a534c399a520d9a7a5a4f10", ...arrival })
    }),
    bindings
  )

describe("screens people open", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("go to the log service with the visitor's country", async () => {
    const sent = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }))
    expect((await openScreen("https://zepay.test", "/payments/$id", watched)).status).toBe(204)
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    const body = sent.mock.calls[0]?.[1]?.body
    expect(body).toContain("Opened /payments/$id in console")
    expect(body).toContain('"stringValue":"BJ"')
  })

  it("say where the visit came from, with anything personal in the link's tags hidden", async () => {
    const sent = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }))
    await openScreen("https://zepay.test", "/", watched, { source: "WhatsApp", campaign: `for ${secrets.email}` })
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    const body = sent.mock.calls[0]?.[1]?.body
    expect(body).toContain("Opened / in console, from whatsapp")
    expect(body).toContain("for [hidden]")
    expect(body).not.toContain(secrets.email)
  })

  it("are dropped when they hold an ID, come from another site, or no log service is set", async () => {
    const sent = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }))
    await openScreen("https://zepay.test", "/payments/pay_01ARZ3NDEKTSV4RRFFQ69G5FAV", watched)
    await openScreen("https://elsewhere.test", "/payments", watched)
    await openScreen("https://zepay.test", "/payments", env)
    expect(sent).not.toHaveBeenCalled()
  })
})
