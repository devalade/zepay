import { env } from "cloudflare:workers"
import { Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { PaymentIntent } from "@zepay/domain"
import {
  addSimulator,
  cardPayment,
  expectErrorBody,
  get,
  post,
  postWithKey,
  put,
  resetData,
  seed
} from "./fixtures.ts"

const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  value: unknown
): S["Type"] => Schema.decodeUnknownSync(schema)(value)

const eventsOf = async (intentId: string): Promise<ReadonlyArray<string>> => {
  const rows = await env.DB.prepare(
    "SELECT tag FROM payment_events WHERE intent_id = ? ORDER BY sequence ASC"
  )
    .bind(intentId)
    .all<{ tag: string }>()
  return rows.results.map((row) => row.tag)
}

const pageOf = Schema.Struct({ data: Schema.Array(PaymentIntent) })

const findPayment = async (description: string): Promise<PaymentIntent> => {
  const response = await get("/v1/payments?limit=20")
  expect(response.status).toBe(200)
  const page = decode(pageOf, await response.json())
  const payment = page.data.find((entry) => entry.description === description)
  if (payment === undefined) {
    expect.fail(`no payment named ${description}`)
  }
  return payment
}

const withEmail = (email: string, description: string) => ({
  ...cardPayment(),
  description,
  metadata: { email }
})

describe("fraud check", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("blocks a payment the fraud provider blocks", async () => {
    await addSimulator()
    const response = await post(
      "/v1/payments",
      withEmail("fraud-block@example.com", "Blocked order")
    )
    expect(response.status).toBe(402)
    await expectErrorBody(response, {
      status: 402,
      type: "PaymentBlocked",
      code: "payment_blocked",
      message: "The fraud check blocked this payment (score 95).",
      retryable: false
    })

    const payment = await findPayment("Blocked order")
    expect(payment.state).toBe("failed")
    expect(payment.fraud?.decision).toBe("block")
    expect(payment.fraud?.score).toBe(95)
    expect(payment.attempts).toHaveLength(0)
    expect(await eventsOf(payment.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "payment_failed"
    ])
  })

  it("holds a reviewed payment for capture even when it asked for automatic capture", async () => {
    await addSimulator()
    const response = await post(
      "/v1/payments",
      withEmail("fraud-review@example.com", "Reviewed order")
    )
    expect(response.status).toBe(201)
    const payment = decode(PaymentIntent, await response.json())

    expect(payment.state).toBe("requires_capture")
    expect(payment.captureMode).toBe("automatic")
    expect(payment.fraud?.decision).toBe("review")
    expect(payment.fraud?.source).toBe("provider")
    expect(payment.attempts).toHaveLength(1)
    expect(payment.attempts[0]?.result).toBe("authorized")

    const counts = await get("/v1/payments/counts")
    expect(counts.status).toBe(200)
    const counted = decode(Schema.Struct({ inReview: Schema.Int }), await counts.json())
    expect(counted.inReview).toBe(1)
    expect(await eventsOf(payment.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "payment_authorized"
    ])

    const captured = await post(`/v1/payments/${payment.id}/capture`, {
      amount: { currency: "NGN", amount: "5000" }
    })
    expect(captured.status).toBe(200)
    expect(decode(PaymentIntent, await captured.json()).state).toBe("succeeded")
  })

  it("rejects a reviewed payment through cancel", async () => {
    await addSimulator()
    const response = await post(
      "/v1/payments",
      withEmail("fraud-review@example.com", "Rejected order")
    )
    expect(response.status).toBe(201)
    const payment = decode(PaymentIntent, await response.json())

    const canceled = await post(`/v1/payments/${payment.id}/cancel`, { reason: "Fraud review rejected" })
    expect(canceled.status).toBe(200)
    expect(decode(PaymentIntent, await canceled.json()).state).toBe("canceled")
  })

  it("allows a payment no rule fires on", async () => {
    await addSimulator()
    const response = await post("/v1/payments", withEmail("ada@example.com", "Allowed order"))
    expect(response.status).toBe(201)
    const payment = decode(PaymentIntent, await response.json())
    expect(payment.state).toBe("succeeded")
    expect(payment.fraud?.decision).toBe("allow")
    expect(await eventsOf(payment.id)).toContain("fraud_checked")
  })

  it("runs the check once across failover tries", async () => {
    const down = await addSimulator({ failureRate: "1" })
    const up = await addSimulator()
    const routing = await put("/v1/routing", {
      rules: [{ id: "prefer-down", when: {}, accounts: [down.id] }],
      bandit: { explorationFloor: 0, decay: 0.99 },
      maxAttempts: 3
    })
    expect(routing.status).toBe(200)

    const response = await post("/v1/payments", withEmail("ada@example.com", "Failover order"))
    expect(response.status).toBe(201)
    const payment = decode(PaymentIntent, await response.json())
    expect(payment.attempts).toHaveLength(2)
    expect(up.id).toBe(payment.attempts[1]?.connectorAccountId)

    const events = await eventsOf(payment.id)
    expect(events.filter((tag) => tag === "fraud_checked")).toHaveLength(1)
    expect(events).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "attempt_recorded",
      "payment_authorized",
      "payment_captured"
    ])
  })

  it("uses the merchant's blocklist", async () => {
    await addSimulator()
    const rules = await put("/v1/fraud_rules", {
      reviewAt: 60,
      blockAt: 85,
      amount: { enabled: true, thresholds: [] },
      velocity: { enabled: true, hourlyLimit: 5, dailyLimit: 20 },
      country: { enabled: true },
      blocklist: {
        enabled: true,
        cardTokens: ["tok_01ARZ3NDEKTSV4RRFFQ69G5FAV"],
        phones: [],
        emails: [],
        ips: [],
        countries: []
      }
    })
    expect(rules.status).toBe(200)

    const response = await post("/v1/payments", withEmail("ada@example.com", "Blocklisted card"))
    expect(response.status).toBe(402)
    await expectErrorBody(response, {
      status: 402,
      type: "PaymentBlocked",
      code: "payment_blocked",
      message: "The fraud check blocked this payment (score 100).",
      retryable: false
    })
  })

  it("replays a blocked payment for the same idempotency key", async () => {
    await addSimulator()
    const key = crypto.randomUUID()
    const first = await postWithKey(
      "/v1/payments",
      withEmail("fraud-block@example.com", "Blocked once"),
      key
    )
    const second = await postWithKey(
      "/v1/payments",
      withEmail("fraud-block@example.com", "Blocked once"),
      key
    )
    expect(first.status).toBe(402)
    expect(second.status).toBe(402)
    await expectErrorBody(second, {
      status: 402,
      type: "PaymentBlocked",
      code: "payment_blocked",
      message: "The fraud check blocked this payment (score 95).",
      retryable: false
    })

    const payment = await findPayment("Blocked once")
    expect((await eventsOf(payment.id)).filter((tag) => tag === "fraud_checked")).toHaveLength(1)
    const rows = await env.DB.prepare("SELECT COUNT(*) AS total FROM payments").first<{ total: number }>()
    expect(rows?.total).toBe(1)
  })

  it("serves the saved fraud rules", async () => {
    const saved = await put("/v1/fraud_rules", {
      reviewAt: 40,
      blockAt: 90,
      amount: { enabled: false, thresholds: [{ currency: "NGN", amount: "250000" }] },
      velocity: { enabled: false, hourlyLimit: 8, dailyLimit: 30 },
      country: { enabled: false },
      blocklist: { enabled: false, cardTokens: ["tok_x"], phones: [], emails: [], ips: [], countries: [] }
    })
    expect(saved.status).toBe(200)
    const read = await get("/v1/fraud_rules")
    expect(read.status).toBe(200)
    const body = decode(
      Schema.Struct({
        reviewAt: Schema.Int,
        blockAt: Schema.Int,
        amount: Schema.Struct({ enabled: Schema.Boolean }),
        velocity: Schema.Struct({ hourlyLimit: Schema.Int })
      }),
      await read.json()
    )
    expect(body.reviewAt).toBe(40)
    expect(body.blockAt).toBe(90)
    expect(body.amount.enabled).toBe(false)
    expect(body.velocity.hourlyLimit).toBe(8)
  })
})
