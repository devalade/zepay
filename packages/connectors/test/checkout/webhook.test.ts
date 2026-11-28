import { expect, it } from "@effect/vitest"
import { DateTime, Effect } from "effect"
import { checkoutWebhookSignature } from "../../src/checkout/index.ts"
import { connectorReference } from "../../src/protocol.ts"
import type { WebhookRequest } from "../../src/protocol.ts"
import { fixtures, run, testConfig } from "./support.ts"

const webhookRequest = (rawBody: string, secret: string = testConfig.webhookSecret): WebhookRequest => ({
  rawBody,
  headers: { "cko-signature": checkoutWebhookSignature(secret, rawBody) }
})

const epochMillis = (iso: string): number => new Date(iso).getTime()

it("signs the raw body with HMAC-SHA256 in hex", () => {
  expect(checkoutWebhookSignature("key", "The quick brown fox jumps over the lazy dog")).toBe(
    "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"
  )
})

it.effect("accepts a signed payment_approved webhook", () =>
  Effect.gen(function*() {
    const rawBody = yield* fixtures.text("webhook-payment-approved.json")
    const { result: event } = yield* run([], (connector) => connector.parseWebhook(webhookRequest(rawBody)))

    expect(event._tag).toBe("payment")
    if (event._tag === "payment") {
      expect(event.eventId).toBe("evt_fake_approved")
      expect(event.rawType).toBe("payment_approved")
      expect(event.reference).toBe(connectorReference("pay_fake_authorized"))
      expect(DateTime.toEpochMillis(event.occurredAt)).toBe(epochMillis("2023-05-22T11:56:04.882Z"))
      expect(event.status).toEqual({
        _tag: "authorized",
        amount: { currency: "NGN", amount: 5000n },
        rawStatus: "payment_approved"
      })
    }
  })
)

it.effect("maps a declined payment webhook to the domain decline code", () =>
  Effect.gen(function*() {
    const rawBody = yield* fixtures.text("webhook-payment-declined.json")
    const { result: event } = yield* run([], (connector) => connector.parseWebhook(webhookRequest(rawBody)))

    expect(event._tag).toBe("payment")
    if (event._tag === "payment") {
      expect(event.status).toEqual({
        _tag: "declined",
        declineCode: "insufficient_funds",
        rawCode: "20051",
        rawMessage: "Insufficient funds"
      })
    }
  })
)

it.effect("maps a refund webhook to the refund reference and payment reference", () =>
  Effect.gen(function*() {
    const rawBody = yield* fixtures.text("webhook-refunded.json")
    const { result: event } = yield* run([], (connector) => connector.parseWebhook(webhookRequest(rawBody)))

    expect(event._tag).toBe("refund")
    if (event._tag === "refund") {
      expect(event.eventId).toBe("evt_fake_refunded")
      expect(event.rawType).toBe("payment_refunded")
      expect(event.reference).toBe(connectorReference("act_fake_refund"))
      expect(event.paymentReference).toBe(connectorReference("pay_fake_eur"))
      expect(event.status).toBe("succeeded")
      expect(event.amount).toEqual({ currency: "EUR", amount: 40_000n })
      expect(DateTime.toEpochMillis(event.occurredAt)).toBe(epochMillis("2023-05-24T09:28:33.751Z"))
    }
  })
)

it.effect("maps a declined refund webhook to failed", () =>
  Effect.gen(function*() {
    const rawBody = yield* fixtures.text("webhook-refund-declined.json")
    const { result: event } = yield* run([], (connector) => connector.parseWebhook(webhookRequest(rawBody)))

    expect(event._tag).toBe("refund")
    if (event._tag === "refund") {
      expect(event.status).toBe("failed")
      expect(event.reference).toBe(connectorReference("act_fake_refund"))
    }
  })
)

it.effect("rejects a webhook whose body changed after signing", () =>
  Effect.gen(function*() {
    const rawBody = yield* fixtures.text("webhook-payment-approved.json")
    const tampered = `${rawBody} `
    const error = yield* run([], (connector) =>
      connector.parseWebhook({ rawBody: tampered, headers: { "cko-signature": checkoutWebhookSignature(testConfig.webhookSecret, rawBody) } })
    ).pipe(Effect.flip)
    expect(error._tag).toBe("ConnectorAuthFailed")
  })
)

it.effect("rejects a webhook signed with a different secret", () =>
  Effect.gen(function*() {
    const rawBody = yield* fixtures.text("webhook-payment-approved.json")
    const error = yield* run([], (connector) =>
      connector.parseWebhook(webhookRequest(rawBody, "whsec_someone_else"))
    ).pipe(Effect.flip)
    expect(error._tag).toBe("ConnectorAuthFailed")
  })
)

it.effect("rejects a webhook with no signature header", () =>
  Effect.gen(function*() {
    const rawBody = yield* fixtures.text("webhook-payment-approved.json")
    const error = yield* run([], (connector) =>
      connector.parseWebhook({ rawBody, headers: {} })
    ).pipe(Effect.flip)
    expect(error._tag).toBe("ConnectorAuthFailed")
  })
)

it.effect("accepts a valid signature through verifyWebhook", () =>
  Effect.gen(function*() {
    const rawBody = yield* fixtures.text("webhook-payment-approved.json")
    yield* run([], (connector) => connector.verifyWebhook(webhookRequest(rawBody)))
  })
)

it.effect("rejects an event type the adapter cannot represent", () =>
  Effect.gen(function*() {
    const rawBody = yield* fixtures.text("webhook-unsupported.json")
    const error = yield* run([], (connector) => connector.parseWebhook(webhookRequest(rawBody))).pipe(Effect.flip)
    expect(error._tag).toBe("ConnectorUnexpectedResponse")
  })
)
