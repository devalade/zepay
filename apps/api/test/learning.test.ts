import { env } from "cloudflare:workers"
import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test"
import { DateTime, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { ConnectorAccountId, PaymentIntent, makeMoney } from "@zepay/domain"
import { connectorReference } from "@zepay/connectors"
import type { WebhookEvent } from "@zepay/connectors"
import { decodeSnapshot, encodeAccountIds } from "../src/payments/protocol.ts"
import { encodePspEvent } from "../src/webhooks/messages.ts"
import { handleQueue } from "../src/webhooks/queue.ts"
import { addSimulator, cardPayment, merchantId, post, resetData, seed } from "./fixtures.ts"

type Status = Extract<WebhookEvent, { readonly _tag: "payment" }>["status"]

const decodeAccountId = Schema.decodeUnknownSync(ConnectorAccountId)

const recordOf = async (accountId: string) => {
  const stub = env.ROUTER_STATS.get(env.ROUTER_STATS.idFromName(merchantId))
  return decodeSnapshot(await stub.snapshot(encodeAccountIds([accountId]))).stats[0]
}

const waitingPayment = async () => {
  const account = await addSimulator()
  const response = await post("/v1/payments", {
    ...cardPayment(),
    paymentMethod: { _tag: "card", token: "tok_01ARZ3NDEKTSV4RRFFQ69G53DS" }
  })
  const payment = Schema.decodeUnknownSync(PaymentIntent)(await response.json())
  expect(payment.state).toBe("requires_action")
  return { account: decodeAccountId(account.id), payment }
}

const answer = async (account: ConnectorAccountId, payment: PaymentIntent, status: Status): Promise<void> => {
  const event: WebhookEvent = {
    _tag: "payment",
    eventId: `evt_${crypto.randomUUID()}`,
    occurredAt: DateTime.makeUnsafe(new Date().toISOString()),
    rawType: status._tag,
    reference: connectorReference(`sim_${payment.id}`),
    status
  }
  const body = encodePspEvent({ connectorAccountId: account, connector: "simulator", event })
  const batch = createMessageBatch("zepay-psp-events", [
    { id: crypto.randomUUID(), timestamp: Date.now(), attempts: 1, body }
  ])
  await handleQueue(batch, env)
  expect((await getQueueResult(batch, createExecutionContext())).retryMessages).toEqual([])
}

const paid: Status = { _tag: "captured", amount: makeMoney(5000n, "NGN"), rawStatus: "captured" }

const declined = (declineCode: "generic_decline" | "insufficient_funds"): Status => ({
  _tag: "declined",
  declineCode,
  rawCode: declineCode,
  rawMessage: declineCode
})

describe("what a payment teaches routing", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("is nothing but the speed while the shopper has not answered", async () => {
    const { account } = await waitingPayment()
    const record = await recordOf(account)
    expect(record?.stats).toEqual({ alpha: 1, beta: 1 })
    expect(record?.answerMs).toBeGreaterThanOrEqual(0)
  })

  it("is an approval once it is paid, counted once however often the provider says so", async () => {
    const { account, payment } = await waitingPayment()
    await answer(account, payment, paid)
    await answer(account, payment, paid)
    expect((await recordOf(account))?.stats).toEqual({ alpha: 2, beta: 1 })
  })

  it("is a failure when the provider declines it", async () => {
    const { account, payment } = await waitingPayment()
    await answer(account, payment, declined("generic_decline"))
    expect((await recordOf(account))?.stats).toEqual({ alpha: 1, beta: 2 })
  })

  it("is nothing when the shopper has no money", async () => {
    const { account, payment } = await waitingPayment()
    await answer(account, payment, declined("insufficient_funds"))
    expect((await recordOf(account))?.stats).toEqual({ alpha: 1, beta: 1 })
  })
})
