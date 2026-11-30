import { env } from "cloudflare:workers"
import { DateTime, Effect, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { PaymentIntent } from "@zepay/domain"
import {
  addSimulator,
  cardPayment,
  eventsOf,
  expectErrorCode,
  get,
  ledgerNet,
  merchantId,
  post,
  put,
  resetData,
  seed
} from "./fixtures.ts"
import { recoverPayment } from "../src/payments/recovery.ts"

const decodeIntent = Schema.decodeUnknownSync(PaymentIntent)

const intentOf = async (id: string): Promise<PaymentIntent> => {
  const response = await get(`/v1/payments/${id}`)
  expect(response.status).toBe(200)
  return decodeIntent(await response.json())
}

const offSessionPayment = async (amount = "5000"): Promise<PaymentIntent> => {
  const response = await post("/v1/payments", { ...cardPayment(amount), offSession: true })
  expect(response.status).toBe(201)
  return decodeIntent(await response.json())
}

const nextTryOf = (payment: PaymentIntent): string => {
  const next = payment.recovery?.nextTryAt
  expect(next).toBeDefined()
  return next === undefined ? "" : DateTime.formatIso(next)
}

const latestPayment = async (): Promise<{ id: string; state: string }> => {
  const row = await env.DB.prepare(
    "SELECT id, state FROM payments WHERE merchant_id = ? ORDER BY created_at DESC, id DESC LIMIT 1"
  )
    .bind(merchantId)
    .first<{ id: string; state: string }>()
  expect(row).not.toBeNull()
  return row ?? { id: "", state: "" }
}

describe("recovery", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("refuses an off-session payment without a saved card or a renewal", async () => {
    const noMethod = await post("/v1/payments", {
      amount: { currency: "NGN", amount: "5000" },
      offSession: true
    })
    await expectErrorCode(noMethod, 422, "validation_failed")

    const mobileMoney = await post("/v1/payments", {
      amount: { currency: "NGN", amount: "5000" },
      offSession: true,
      paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "+2348012345678" }
    })
    await expectErrorCode(mobileMoney, 422, "validation_failed")
  })

  it("never recovers a payment the shopper is present for", async () => {
    await addSimulator({ declineCode: "insufficient_funds" })
    const response = await post("/v1/payments", cardPayment("5000"))
    expect(response.status).toBe(402)
    const row = await latestPayment()
    expect(row.state).toBe("failed")
    expect(await eventsOf(row.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "payment_failed"
    ])
    const intent = await intentOf(row.id)
    expect(intent.recovery).toBeUndefined()
  })

  it("moves a soft-declined off-session payment into recovering", async () => {
    await addSimulator({ declineCode: "insufficient_funds" })
    const payment = await offSessionPayment()

    expect(payment.state).toBe("recovering")
    expect(payment.offSession).toBe(true)
    expect(payment.recovery?.tries).toHaveLength(1)
    expect(payment.recovery?.tries[0]?.declineCode).toBe("insufficient_funds")
    expect(await eventsOf(payment.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "recovery_scheduled"
    ])

    const startedAt = payment.recovery?.startedAt
    const nextTryAt = payment.recovery?.nextTryAt
    expect(startedAt).toBeDefined()
    expect(nextTryAt).toBeDefined()
    if (startedAt !== undefined && nextTryAt !== undefined) {
      expect(DateTime.toEpochMillis(nextTryAt) - DateTime.toEpochMillis(startedAt)).toBe(86_400_000)
    }
  })

  it("recovers on the planned try and posts the money and the event", async () => {
    await addSimulator({ declineCode: "insufficient_funds", declineTimes: "1" })
    const endpoint = await post("/v1/webhook_endpoints", {
      url: "https://merchant.example/hooks/recovery",
      events: ["payment.recovered"]
    })
    expect(endpoint.status).toBe(201)

    const payment = await offSessionPayment()
    const outcome = await Effect.runPromise(recoverPayment(env, payment.id, nextTryOf(payment)))
    expect(outcome.outcome).toBe("recovered")

    const recovered = await intentOf(payment.id)
    expect(recovered.state).toBe("succeeded")
    expect(recovered.recovery?.stopReason).toBe("recovered")
    expect(recovered.attempts).toHaveLength(2)
    expect(recovered.attempts.at(-1)?.result).toBe("captured")
    expect(await eventsOf(payment.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "recovery_scheduled",
      "recovery_resumed",
      "attempt_recorded",
      "payment_authorized",
      "payment_recovered"
    ])

    expect(await ledgerNet("authorized")).toBe(0n)
    expect(await ledgerNet("captured")).toBe(-5000n)
    expect(await ledgerNet("merchant_receivable")).toBe(5000n)

    const overview = await get(
      `/v1/analytics/overview?to=${encodeURIComponent(DateTime.formatIso(recovered.updatedAt))}`
    )
    expect(overview.status).toBe(200)
    const analytics = Schema.decodeUnknownSync(
      Schema.Struct({ recovered: Schema.Array(Schema.Struct({ currency: Schema.String, amount: Schema.BigIntFromString })) })
    )(await overview.json())
    expect(analytics.recovered).toEqual([{ currency: "NGN", amount: 5000n }])

    const event = await env.DB.prepare(
      "SELECT event_id FROM payment_events WHERE intent_id = ? AND tag = 'payment_recovered'"
    )
      .bind(payment.id)
      .first<{ event_id: string }>()
    expect(event).not.toBeNull()
    const delivery = await env.DB.prepare(
      "SELECT id FROM webhook_deliveries WHERE event_id = ?"
    )
      .bind(event?.event_id ?? "")
      .first<{ id: string }>()
    expect(delivery).not.toBeNull()
  })

  it("stops at the first hard decline", async () => {
    await addSimulator({ declineCode: "expired_card" })
    const response = await post("/v1/payments", { ...cardPayment("5000"), offSession: true })
    expect(response.status).toBe(402)
    const row = await latestPayment()
    expect(row.state).toBe("failed")
    expect(await eventsOf(row.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "payment_failed"
    ])
    expect((await intentOf(row.id)).recovery).toBeUndefined()
  })

  it("fails after the plan runs out of tries", async () => {
    await addSimulator({ declineCode: "insufficient_funds" })
    let payment = await offSessionPayment()
    let outcome = "waiting"
    while (outcome === "waiting") {
      const result = await Effect.runPromise(recoverPayment(env, payment.id, nextTryOf(payment)))
      outcome = result.outcome
      payment = await intentOf(payment.id)
    }
    expect(outcome).toBe("failed")
    expect(payment.state).toBe("failed")
    expect(payment.recovery?.stopReason).toBe("failed")
    const tries = payment.recovery?.tries.length ?? 0
    expect(tries).toBeGreaterThanOrEqual(2)
    expect(tries).toBeLessThanOrEqual(4)
    expect((await eventsOf(payment.id)).at(-1)).toBe("payment_failed")
  })

  it("prefers another provider account for a processing error", async () => {
    const declining = await addSimulator({ declineCode: "generic_decline" })
    const healthy = await addSimulator()
    const routing = await put("/v1/routing", {
      rules: [{ id: "prefer-declining", when: {}, accounts: [declining.id, healthy.id] }],
      bandit: { explorationFloor: 0, decay: 0.99 },
      maxAttempts: 3
    })
    expect(routing.status).toBe(200)

    const payment = await offSessionPayment()
    expect(payment.state).toBe("recovering")
    expect(payment.attempts.at(-1)?.connectorAccountId).toBe(declining.id)

    const outcome = await Effect.runPromise(recoverPayment(env, payment.id, nextTryOf(payment)))
    expect(outcome.outcome).toBe("recovered")
    const recovered = await intentOf(payment.id)
    expect(recovered.state).toBe("succeeded")
    expect(recovered.attempts.at(-1)?.connectorAccountId).toBe(healthy.id)
    expect(recovered.attempts.at(-1)?.result).toBe("captured")
  })
})
