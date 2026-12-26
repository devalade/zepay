import { env } from "cloudflare:workers"
import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test"
import { Schema } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { PaymentIntent } from "@zepay/domain"
import { receiptMail } from "../src/receipts/mail.ts"
import { encodeReceipt } from "../src/webhooks/messages.ts"
import { handleQueue } from "../src/webhooks/queue.ts"
import { addSimulator, cardPayment, post, resetData, seed } from "./fixtures.ts"

const pay = async (extra: Record<string, string>): Promise<PaymentIntent> => {
  const response = await post("/v1/payments", { ...cardPayment("5000"), description: "Order 12", metadata: extra })
  expect(response.status).toBe(201)
  return Schema.decodeUnknownSync(PaymentIntent)(await response.json())
}

const deliver = async (payment: PaymentIntent, bindings: Env = env) => {
  const batch = createMessageBatch("zepay-webhooks-out", [
    {
      id: crypto.randomUUID(),
      timestamp: new Date(),
      attempts: 1,
      body: encodeReceipt({ receiptFor: payment.id })
    }
  ])
  const ctx = createExecutionContext()
  await handleQueue(batch, bindings)
  return getQueueResult(batch, ctx)
}

const sent = async (): Promise<ReadonlyArray<{ recipient: string; subject: string; body: string }>> => {
  const rows = await env.DB.prepare("SELECT recipient, subject, body FROM mail_outbox ORDER BY id").all<{
    recipient: string
    subject: string
    body: string
  }>()
  return rows.results
}

describe("receipts", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
    await addSimulator()
  })

  it("sends one receipt for a paid payment, however often it is handled", async () => {
    const payment = await pay({ email: "ada@example.com" })

    // The commit path queued it; the worker's own consumer delivers.
    await vi.waitFor(async () => expect(await sent()).toHaveLength(1), { timeout: 15_000, interval: 250 })
    await deliver(payment)
    await deliver(payment)

    const mails = await sent()
    expect(mails).toHaveLength(1)
    expect(mails[0]?.recipient).toBe("ada@example.com")
    expect(mails[0]?.subject).toBe("Test: Your receipt from Merchant 5FAV")
    expect(mails[0]?.body).toContain("Order 12\nAmount: NGN 50.00\nPaid with: Card\n")
    expect(mails[0]?.body).toContain(`Reference: ${payment.id}`)
  }, 30_000)

  it("sends nothing for a payment without an email", async () => {
    const payment = await pay({})

    await deliver(payment)

    expect(await sent()).toEqual([])
  })

  it("asks to be retried when the mail is refused, without touching the payment", async () => {
    const refusing: Env = {
      ...env,
      MAIL_CAPTURE: "0",
      EMAIL: { send: () => Promise.reject(new Error("mail is down")) }
    }
    const payment = await pay({ email: "ada@example.com" })

    const refused = await deliver(payment, refusing)
    await deliver(payment)

    expect(payment.state).toBe("succeeded")
    expect(refused.retryMessages).toHaveLength(1)
    expect(await sent()).toHaveLength(1)
  }, 30_000)

  it("escapes what the business and the order say", () => {
    const mail = receiptMail({
      to: "ada@example.com",
      business: "A & <B>",
      bought: "<a href=\"x\">Ledger</a>",
      amount: { currency: "XOF", amount: 2500n },
      method: undefined,
      paidAt: "2026-12-26T10:00:00.000Z",
      reference: "pay_1",
      test: false
    })

    expect(mail.subject).toBe("Your receipt from A & <B>")
    expect(mail.html).toContain("A &amp; &lt;B&gt;")
    expect(mail.html).toContain("&lt;a href=&quot;x&quot;&gt;Ledger&lt;/a&gt;")
  })
})
