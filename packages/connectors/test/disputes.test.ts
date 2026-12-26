import { createHmac } from "node:crypto"
import { Effect, Option } from "effect"
import { describe, expect, it } from "vitest"
import { decodeAdyenNotification, parsedNotificationOf } from "../src/adyen/webhook.ts"
import { checkoutWebhookSignature, parseCheckoutWebhook } from "../src/checkout/webhook.ts"
import { parsePaystackWebhook } from "../src/paystack/webhook.ts"
import { webhookEventOf } from "../src/stripe/webhook.ts"

const secret = "whsec_test_fake"

const stripe = (type: string, dispute: Record<string, string>) =>
  Effect.runPromise(
    webhookEventOf(
      JSON.stringify({
        id: "evt_1",
        object: "event",
        type,
        created: 1_798_765_432,
        data: { object: { id: "du_1", object: "dispute", payment_intent: "pi_1", ...dispute } }
      })
    )
  )

const adyen = (eventCode: string, more: Record<string, string | Record<string, string>> = {}) => {
  const body = JSON.stringify({
    live: "true",
    notificationItems: [
      {
        NotificationRequestItem: {
          pspReference: "9915555555555555",
          originalReference: "9913333333333333",
          merchantAccountCode: "SHOP",
          merchantReference: "order",
          amount: { currency: "EUR", value: 1000 },
          eventCode,
          eventDate: "2026-03-13T11:35:42+01:00",
          success: "true",
          ...more
        }
      }
    ]
  })
  return Option.map(Option.flatMap(decodeAdyenNotification(body), parsedNotificationOf), ({ event }) => event)
}

const checkout = (type: string) => {
  const rawBody = JSON.stringify({
    id: "evt_b6",
    type,
    created_on: "2025-12-15T15:20:32.582+00:00",
    version: "1.2.0",
    data: {
      id: "dsp_9r",
      category: "fraudulent",
      amount: 8150,
      currency: "GBP",
      reason_code: "10.4",
      payment_id: "pay_cn",
      payment_action_id: "act_7B"
    }
  })
  return Effect.runPromise(
    parseCheckoutWebhook(secret, { rawBody, headers: { "cko-signature": checkoutWebhookSignature(secret, rawBody) } })
  )
}

const paystack = (event: string, dispute: Record<string, string>) => {
  const rawBody = JSON.stringify({
    event,
    data: { id: 358_950, currency: "NGN", transaction: { id: 89, reference: "zp-ref-1" }, ...dispute }
  })
  return Effect.runPromise(
    parsePaystackWebhook(secret, {
      rawBody,
      headers: { "x-paystack-signature": createHmac("sha512", secret).update(rawBody).digest("hex") }
    })
  )
}

describe("disputes", () => {
  it("come from Stripe", async () => {
    expect(await stripe("charge.dispute.created", { reason: "fraudulent", status: "needs_response" })).toMatchObject({
      _tag: "dispute",
      paymentReference: "pi_1",
      status: "open",
      fraud: true
    })
    expect(await stripe("charge.dispute.closed", { reason: "product_not_received", status: "won" })).toMatchObject({
      status: "won",
      fraud: false
    })
    expect(await stripe("charge.dispute.closed", { reason: "general", status: "lost" })).toMatchObject({ status: "lost" })
  })

  it("come from Adyen, and are skipped when Adyen does not name the payment", () => {
    const fraud = { additionalData: { chargebackReasonCode: "10.4" }, reason: "Other Fraud-Card Absent Environment" }
    expect(Option.getOrThrow(adyen("CHARGEBACK", fraud))).toMatchObject({
      _tag: "dispute",
      paymentReference: "9913333333333333",
      status: "open",
      fraud: true
    })
    expect(Option.getOrThrow(adyen("NOTIFICATION_OF_FRAUD"))).toMatchObject({ status: "open", fraud: true })
    expect(
      Option.getOrThrow(adyen("SECOND_CHARGEBACK", { reason: "Merchandise/Services Not Received" }))
    ).toMatchObject({ status: "lost", fraud: false })
    expect(Option.getOrThrow(adyen("CHARGEBACK_REVERSED"))).toMatchObject({ status: "won" })
    expect(Option.isNone(adyen("CHARGEBACK_REVERSED", { originalReference: "" }))).toBe(true)
  })

  it("come from Checkout.com", async () => {
    expect(await checkout("dispute_received")).toMatchObject({
      _tag: "dispute",
      paymentReference: "pay_cn",
      status: "open",
      fraud: true
    })
    expect(await checkout("dispute_won")).toMatchObject({ status: "won" })
    expect(await checkout("dispute_expired")).toMatchObject({ status: "lost" })
  })

  it("come from Paystack", async () => {
    expect(await paystack("charge.dispute.create", { category: "fraud", status: "awaiting-merchant-feedback" })).toMatchObject({
      _tag: "dispute",
      paymentReference: "zp-ref-1",
      status: "open",
      fraud: true
    })
    expect(await paystack("charge.dispute.resolve", { resolution: "declined" })).toMatchObject({ status: "won", fraud: false })
    expect(await paystack("charge.dispute.resolve", { resolution: "merchant-accepted" })).toMatchObject({ status: "lost" })
  })
})
