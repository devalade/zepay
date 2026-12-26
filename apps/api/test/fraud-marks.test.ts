import { env } from "cloudflare:workers"
import { createMessageBatch } from "cloudflare:test"
import { DateTime, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { PaymentView, TokenCreateResponse } from "@zepay/api-spec"
import { connectorReference } from "@zepay/connectors"
import { ConnectorAccountId, FraudRules, PaymentIntent } from "@zepay/domain"
import { encodePspEvent } from "../src/webhooks/messages.ts"
import { handleQueue } from "../src/webhooks/queue.ts"
import { addSimulator, expectErrorCode, get, hashOf, merchantId, post, put, resetData, seed } from "./fixtures.ts"

const decodePayment = Schema.decodeUnknownSync(PaymentIntent)
const decodeView = Schema.decodeUnknownSync(PaymentView)
const decodeRules = Schema.decodeUnknownSync(FraudRules)

const pageKey = "pk_test_0123456789abcdef0123456789abcdef0123456789abcdef"

const prepare = async (): Promise<void> => {
  await resetData()
  await seed()
  await env.DB.prepare(
    `INSERT INTO api_keys (id, merchant_id, kind, mode, key_hash, prefix, status, created_at)
     VALUES ('key_page', ?, 'publishable', 'test', ?, ?, 'active', '2026-01-01T00:00:00.000Z')`
  )
    .bind(merchantId, await hashOf(pageKey), pageKey.slice(0, 12))
    .run()
}

const cardNumber = "4242424242424242"

const typed = async (number = cardNumber): Promise<string> => {
  const response = await post("/v1/tokens", { card: { number, expMonth: 12, expYear: 2030, cvc: "864" } }, pageKey)
  expect(response.status).toBe(201)
  return Schema.decodeUnknownSync(TokenCreateResponse)(await response.json()).id
}

const pay = async (token: string, email: string, metadata: Record<string, string> = {}): Promise<Response> =>
  post("/v1/payments", {
    amount: { currency: "NGN", amount: "5000" },
    paymentMethod: { _tag: "card", token },
    metadata: { email, ...metadata },
    confirm: true
  })

const paid = async (response: Response): Promise<PaymentIntent> => {
  expect(response.status).toBe(201)
  return decodePayment(await response.json())
}

const viewOf = async (id: string) => decodeView(await (await get(`/v1/payments/${id}`)).json())
const rules = async () => decodeRules(await (await get("/v1/fraud_rules")).json())

const dispute = async (payment: PaymentIntent, account: string, status: "open" | "won" | "lost", fraud: boolean) => {
  const body = encodePspEvent({
    connectorAccountId: Schema.decodeUnknownSync(ConnectorAccountId)(account),
    connector: "simulator",
    event: {
      _tag: "dispute",
      eventId: `evt_${crypto.randomUUID()}`,
      occurredAt: DateTime.makeUnsafe(new Date().toISOString()),
      rawType: "dispute",
      paymentReference: connectorReference(`sim_${payment.id}`),
      status,
      fraud
    }
  })
  await handleQueue(
    createMessageBatch("zepay-psp-events", [{ id: crypto.randomUUID(), timestamp: Date.now(), attempts: 1, body }]),
    env
  )
}

describe("a payment that turned out to be fraud", () => {
  beforeEach(prepare)

  it("holds the next payment with the same card, typed again under another email", async () => {
    await addSimulator()
    const first = await paid(await pay(await typed(), "one@example.com"))
    expect((await put(`/v1/payments/${first.id}/fraud`, { fraud: true })).status).toBe(200)
    expect((await viewOf(first.id)).markedFraud).toBe(true)
    const next = await paid(await pay(await typed(), "two@example.com"))
    expect(next.state).toBe("requires_capture")
    expect(next.fraud?.reasons).toContain("An earlier payment with this card, phone or email was fraud.")
    expect((await paid(await pay(await typed("5555555555554444"), "three@example.com"))).state).toBe("succeeded")
  })

  it("is blocked in one step, and let in again when the mark is taken back", async () => {
    await addSimulator()
    const first = await paid(await pay(await typed(), "One@Example.com"))
    await put(`/v1/payments/${first.id}/fraud`, { fraud: true, block: true })
    expect((await rules()).blocklist).toMatchObject({ emails: ["one@example.com"] })
    await expectErrorCode(await pay(await typed(), "two@example.com"), 402, "payment_blocked")
    await expectErrorCode(await pay(await typed("5555555555554444"), "one@example.com"), 402, "payment_blocked")

    await put(`/v1/payments/${first.id}/fraud`, { fraud: false })
    expect((await rules()).blocklist).toMatchObject({ emails: [], cardTokens: [] })
    expect((await viewOf(first.id)).markedFraud).toBeUndefined()
    expect((await paid(await pay(await typed(), "one@example.com"))).state).toBe("succeeded")
  })

  it("is learned from a dispute, until the seller wins it", async () => {
    const account = await addSimulator()
    const first = await paid(await pay(await typed(), "one@example.com"))
    await dispute(first, account.id, "open", true)
    expect(await viewOf(first.id)).toMatchObject({ dispute: "open", state: "succeeded" })
    expect(await (await get("/v1/payments/counts")).json()).toMatchObject({ needsYou: 1, inReview: 0 })
    expect((await paid(await pay(await typed(), "two@example.com"))).state).toBe("requires_capture")
    await dispute(first, account.id, "won", true)
    expect((await viewOf(first.id)).dispute).toBeUndefined()
    expect((await paid(await pay(await typed(), "three@example.com"))).state).toBe("succeeded")
  })

  it("does not hold a shopper for a dispute about the goods", async () => {
    const account = await addSimulator()
    const first = await paid(await pay(await typed(), "one@example.com"))
    await dispute(first, account.id, "lost", false)
    const next = await paid(await pay(await typed(), "one@example.com"))
    expect(next.state).toBe("succeeded")
    expect(next.fraud?.score).toBe(40)
  })
})

describe("the seller's answer to a held payment", () => {
  beforeEach(prepare)

  const abroad = { shopper_country: "NG", card_country: "US" }

  it("lets the same card through next time when they took the money", async () => {
    await addSimulator()
    const held = await paid(await pay(await typed(), "one@example.com", abroad))
    expect(held.state).toBe("requires_capture")
    await post(`/v1/payments/${held.id}/capture`, {})
    expect((await paid(await pay(await typed(), "one@example.com", abroad))).state).toBe("succeeded")
    const stranger = await pay(await typed("5555555555554444"), "one@example.com", abroad)
    expect((await paid(stranger)).state).toBe("requires_capture")
  })

  it("blocks the same signs next time when they refused it", async () => {
    await addSimulator()
    const held = await paid(await pay(await typed(), "one@example.com", abroad))
    await post(`/v1/payments/${held.id}/cancel`, {})
    await expectErrorCode(await pay(await typed(), "two@example.com", abroad), 402, "payment_blocked")
  })
})
