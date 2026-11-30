import { env } from "cloudflare:workers"
import { createExecutionContext, createMessageBatch, getQueueResult, SELF } from "cloudflare:test"
import { DateTime, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { ConnectorAccountId, PaymentIntent, makeMoney } from "@zepay/domain"
import {
  WebhookEvent,
  connectorReference,
  signSimulatorWebhook,
  simulatorDefaults,
  simulatorWebhookHeader
} from "@zepay/connectors"
import {
  addSimulator,
  cardPayment,
  eventsOf,
  get,
  ledgerNet,
  post,
  resetData,
  seed
} from "./fixtures.ts"
import { encodePspEvent } from "../src/webhooks/messages.ts"
import { handleQueue } from "../src/webhooks/queue.ts"

const decodePayment = (value: unknown): PaymentIntent => Schema.decodeUnknownSync(PaymentIntent)(value)

const accountId = (value: string): ConnectorAccountId => Schema.decodeUnknownSync(ConnectorAccountId)(value)

const threeDsPayment = (captureMode: "automatic" | "manual") => ({
  ...cardPayment(),
  paymentMethod: { _tag: "card", token: "tok_01ARZ3NDEKTSV4RRFFQ69G53DS" },
  captureMode
})

const paymentEvent = (
  intent: PaymentIntent,
  eventId: string,
  status: Extract<WebhookEvent, { readonly _tag: "payment" }>["status"]
): WebhookEvent => ({
  _tag: "payment",
  eventId,
  occurredAt: DateTime.makeUnsafe(new Date().toISOString()),
  rawType: status._tag,
  reference: connectorReference(`sim_${intent.id}`),
  status
})

const signedPost = async (path: string, event: WebhookEvent): Promise<Response> => {
  const body = Schema.encodeSync(Schema.fromJsonString(WebhookEvent))(event)
  return SELF.fetch(`https://api.zepay.test${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [simulatorWebhookHeader]: signSimulatorWebhook(simulatorDefaults.webhookSecret, body)
    },
    body
  })
}

const deliverPspEvents = async (bodies: ReadonlyArray<string>) => {
  const batch = createMessageBatch(
    "zepay-psp-events",
    bodies.map((body, index) => ({
      id: `msg_${crypto.randomUUID()}_${index}`,
      timestamp: Date.now(),
      attempts: 1,
      body
    }))
  )
  const ctx = createExecutionContext()
  await handleQueue(batch, env)
  return getQueueResult(batch, ctx)
}

/**
 * Creates a payment whose card forces the challenge, then posts the signed
 * simulator webhook that reports the provider's answer and runs the queue the
 * inbound route fed.
 */
const settleChallenge = async (
  captureMode: "automatic" | "manual",
  status: Extract<WebhookEvent, { readonly _tag: "payment" }>["status"]
): Promise<PaymentIntent> => {
  const account = await addSimulator()
  const created = await post("/v1/payments", threeDsPayment(captureMode))
  expect(created.status).toBe(201)
  const challenged = decodePayment(await created.json())
  expect(challenged.state).toBe("requires_action")
  expect(challenged.attempts[0]?.result).toBe("pending")

  const event = paymentEvent(challenged, `evt_three_ds_${crypto.randomUUID()}`, status)
  const accepted = await signedPost(`/webhooks/simulator/${account.id}`, event)
  expect(accepted.status).toBe(202)
  const delivered = await deliverPspEvents([
    encodePspEvent({ connectorAccountId: accountId(account.id), connector: "simulator", event })
  ])
  expect(delivered.retryMessages).toEqual([])
  return decodePayment(await (await get(`/v1/payments/${challenged.id}`)).json())
}

describe("a payment whose 3DS challenge completes by signed webhook", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("settles the attempt and the hold instead of leaving the attempt pending", async () => {
    const settled = await settleChallenge("manual", {
      _tag: "authorized",
      amount: makeMoney(5000n, "NGN"),
      rawStatus: "authorized"
    })

    expect(settled.state).toBe("requires_capture")
    expect(settled.attempts).toHaveLength(1)
    expect(settled.attempts[0]?.result).toBe("authorized")
    expect(settled.attempts[0]?.nextAction).toBeUndefined()
    // The settled attempt is what a later capture resolves its provider
    // reference from, which is the read that used to die.
    expect(await eventsOf(settled.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "action_required",
      "action_completed",
      "attempt_recorded",
      "payment_authorized"
    ])
    expect(await ledgerNet("authorized")).toBe(-5000n)
    expect(await ledgerNet("merchant_receivable")).toBe(5000n)
    expect(await ledgerNet("captured")).toBe(0n)
  })

  it("captures the hold the challenge authenticated once the merchant asks", async () => {
    const settled = await settleChallenge("manual", {
      _tag: "authorized",
      amount: makeMoney(5000n, "NGN"),
      rawStatus: "authorized"
    })
    expect(settled.state).toBe("requires_capture")

    const captured = await post(`/v1/payments/${settled.id}/capture`, {})
    expect(captured.status).toBe(200)
    const final = decodePayment(await captured.json())
    expect(final.state).toBe("succeeded")
    // A merchant capture moves the money; it does not rewrite the attempt the
    // webhook settled.
    expect(final.attempts).toHaveLength(1)
    expect(final.attempts[0]?.result).toBe("authorized")
    expect(await eventsOf(final.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "action_required",
      "action_completed",
      "attempt_recorded",
      "payment_authorized",
      "payment_captured"
    ])
    expect(await ledgerNet("authorized")).toBe(0n)
    expect(await ledgerNet("captured")).toBe(-5000n)
    expect(await ledgerNet("merchant_receivable")).toBe(5000n)
  })

  it("lets the provider capture the challenge it authenticated", async () => {
    const settled = await settleChallenge("automatic", {
      _tag: "captured",
      amount: makeMoney(5000n, "NGN"),
      rawStatus: "captured"
    })

    expect(settled.state).toBe("succeeded")
    expect(await eventsOf(settled.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "action_required",
      "action_completed",
      "attempt_recorded",
      "payment_authorized",
      "payment_captured"
    ])
    expect(await ledgerNet("authorized")).toBe(0n)
    expect(await ledgerNet("captured")).toBe(-5000n)
    expect(await ledgerNet("merchant_receivable")).toBe(5000n)
  })
})
