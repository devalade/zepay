import { it, expect } from "@effect/vitest"
import { Effect, Fiber, Layer } from "effect"
import type { Duration } from "effect"
import { HttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { makeMoney } from "@zepay/domain"
import type { ConnectorError, Money, PaymentMethod } from "@zepay/domain"
import type { ConnectorShape } from "../src/Connector.ts"
import { connectorReference } from "../src/protocol.ts"
import type { AuthorizeRequest, WebhookEvent, WebhookRequest } from "../src/protocol.ts"
import {
  declineCodeOf,
  makeStripeConnector,
  signStripeWebhook,
  stripeApiBase,
  stripeDeclineTable,
  stripeDefaults
} from "../src/stripe/index.ts"
import type { StripeConfig } from "../src/stripe/index.ts"
import { makeMockHttpClient } from "../src/testkit/http.ts"
import type { MockHttpClient, MockRoute } from "../src/testkit/http.ts"
import { makeNodeFixtureLoader } from "../src/testkit/node.ts"
import { card, connectorAccountId, paymentId, plainToken, refundId } from "./support.ts"

const fixtures = makeNodeFixtureLoader(`${import.meta.dirname}/fixtures/stripe`)

const eventCreatedSeconds = 1_798_765_432
const eventCreatedMillis = eventCreatedSeconds * 1000

const stripeConfig = (overrides: Partial<StripeConfig> = {}): StripeConfig => ({
  secretKey: "sk_test_fake_zepay",
  webhookSecret: "whsec_fake_zepay",
  ...stripeDefaults,
  ...overrides
})

const config = stripeConfig()

const usd = (amount: bigint): Money => makeMoney(amount, "USD")

const cardToken = card(plainToken)

const authorizeRequest = (overrides: Partial<AuthorizeRequest> = {}): AuthorizeRequest => ({
  paymentId,
  connectorAccountId,
  amount: usd(1000n),
  captureMode: "manual",
  paymentMethod: cardToken,
  idempotencyKey: "idem-authorize-1",
  metadata: { order: "ZP-1" },
  ...overrides
})

const paymentIntentRoute = (response: MockRoute["responses"][number]): MockRoute => ({
  method: "POST",
  url: `${stripeApiBase}/payment_intents`,
  responses: [response]
})

const declineRoute = (declineCode: string): MockRoute =>
  paymentIntentRoute({
    status: 402,
    body: JSON.stringify({
      error: {
        type: "card_error",
        code: "card_declined",
        decline_code: declineCode,
        message: "Your card was declined."
      }
    })
  })

const withStripe = <A, E>(
  routes: ReadonlyArray<MockRoute>,
  use: (connector: ConnectorShape) => Effect.Effect<A, E, HttpClient.HttpClient>
): Effect.Effect<{ readonly result: A; readonly mock: MockHttpClient }, E> =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient(routes)
    const connector = yield* makeStripeConnector(config)
    const result = yield* use(connector).pipe(Effect.provide(mock.layer))
    return { result, mock }
  })

const raise = (
  routes: ReadonlyArray<MockRoute>,
  use: (connector: ConnectorShape) => Effect.Effect<unknown, ConnectorError, HttpClient.HttpClient>
): Effect.Effect<ConnectorError> =>
  Effect.flip(Effect.map(withStripe(routes, use), (outcome) => outcome.result)).pipe(Effect.orDie)

const verifyWebhook = (request: WebhookRequest): Effect.Effect<void, ConnectorError> =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([])
    const connector = yield* makeStripeConnector(config)
    return yield* connector.verifyWebhook(request).pipe(Effect.provide(mock.layer))
  })

const parseWebhook = (request: WebhookRequest): Effect.Effect<WebhookEvent, ConnectorError> =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([])
    const connector = yield* makeStripeConnector(config)
    return yield* connector.parseWebhook(request).pipe(Effect.provide(mock.layer))
  })

const slowClient = (mock: MockHttpClient, delay: Duration.Input): Layer.Layer<HttpClient.HttpClient> =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.map(HttpClient.HttpClient, HttpClient.transform((effect) => Effect.delay(effect, delay)))
  ).pipe(Layer.provide(mock.layer))

it.effect("authorizes a manual capture and sends the documented request", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payment-intent-requires-capture.json")
    const { result, mock } = yield* withStripe([paymentIntentRoute({ status: 200, body })], (connector) =>
      connector.authorize(
        authorizeRequest({
          amount: usd(1000n),
          description: "Order ZP-1",
          returnUrl: "https://zepay.test/return"
        })
      )
    )
    expect(result._tag).toBe("authorized")
    if (result._tag === "authorized") {
      expect(result.reference).toBe(connectorReference("pi_fake_zepay"))
      expect(result.amount).toEqual(usd(1000n))
      expect(result.rawStatus).toBe("requires_capture")
      expect(result.captured).toBeUndefined()
      expect(result.pending).toBeUndefined()
    }

    const received = yield* mock.received
    expect(received).toHaveLength(1)
    expect(received[0]?.method).toBe("POST")
    expect(received[0]?.url).toBe(`${stripeApiBase}/payment_intents`)
    expect(received[0]?.headers["authorization"]).toBe("Bearer sk_test_fake_zepay")
    expect(received[0]?.headers["idempotency-key"]).toBe("idem-authorize-1")
    expect(received[0]?.headers["content-type"]).toContain("application/x-www-form-urlencoded")

    const form = new URLSearchParams(received[0]?.body ?? "")
    expect(form.get("amount")).toBe("1000")
    expect(form.get("currency")).toBe("usd")
    expect(form.get("capture_method")).toBe("manual")
    expect(form.get("payment_method")).toBe(plainToken)
    expect(form.get("confirm")).toBe("true")
    expect(form.get("description")).toBe("Order ZP-1")
    expect(form.get("return_url")).toBe("https://zepay.test/return")
    expect(form.get("metadata[order]")).toBe("ZP-1")
  })
)

it.effect("reports an automatic capture as captured with the Stripe status kept", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payment-intent-succeeded.json")
    const { result } = yield* withStripe([paymentIntentRoute({ status: 200, body })], (connector) =>
      connector.authorize(authorizeRequest({ captureMode: "automatic" }))
    )
    expect(result._tag).toBe("authorized")
    if (result._tag === "authorized") {
      expect(result.rawStatus).toBe("succeeded")
      expect(result.amount).toEqual(usd(1000n))
      expect(result.captured).toBe(true)
      expect(result.pending).toBeUndefined()
    }
  })
)

it.effect("reports a processing intent as pending instead of authorized", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payment-intent-processing.json")
    const { result } = yield* withStripe([paymentIntentRoute({ status: 200, body })], (connector) =>
      connector.authorize(authorizeRequest({ captureMode: "automatic" }))
    )
    expect(result._tag).toBe("authorized")
    if (result._tag === "authorized") {
      expect(result.rawStatus).toBe("processing")
      expect(result.pending).toBe(true)
      expect(result.captured).toBeUndefined()
    }
  })
)

it.effect("returns the 3DS redirect as requires_action", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payment-intent-requires-action.json")
    const { result } = yield* withStripe([paymentIntentRoute({ status: 200, body })], (connector) =>
      connector.authorize(authorizeRequest())
    )
    expect(result._tag).toBe("requires_action")
    if (result._tag === "requires_action") {
      expect(result.nextAction._tag).toBe("redirect_to_url")
      if (result.nextAction._tag === "redirect_to_url") {
        expect(result.nextAction.url).toBe("https://hooks.stripe.test/3ds/pi_fake_zepay")
        expect(result.nextAction.returnUrl).toBe("https://zepay.test/return")
      }
    }
  })
)

const declineRows = Array.from(stripeDeclineTable.entries()).map(([raw, expected]) => ({ raw, expected }))

it.effect.each(declineRows)("maps the Stripe decline $raw to $expected", ({ raw, expected }) =>
  Effect.gen(function*() {
    const error = yield* raise([declineRoute(raw)], (connector) => connector.authorize(authorizeRequest()))
    expect(error._tag).toBe("ConnectorDeclined")
    if (error._tag === "ConnectorDeclined") {
      expect(error.declineCode).toBe(expected)
      expect(error.rawCode).toBe(raw)
      expect(error.rawMessage).toBe("Your card was declined.")
    }
    expect(declineCodeOf(raw)).toBe(expected)
  })
)

it.effect("maps an unknown decline code to generic_decline and keeps the raw code", () =>
  Effect.gen(function*() {
    const error = yield* raise([declineRoute("brand_new_issuer_code")], (connector) =>
      connector.authorize(authorizeRequest())
    )
    expect(error._tag).toBe("ConnectorDeclined")
    if (error._tag === "ConnectorDeclined") {
      expect(error.declineCode).toBe("generic_decline")
      expect(error.rawCode).toBe("brand_new_issuer_code")
    }
  })
)

it.effect("falls back to the error code when Stripe sends no decline_code", () =>
  Effect.gen(function*() {
    const route = paymentIntentRoute({
      status: 402,
      body: JSON.stringify({
        error: { type: "card_error", code: "expired_card", message: "Your card has expired." }
      })
    })
    const error = yield* raise([route], (connector) => connector.authorize(authorizeRequest()))
    expect(error._tag).toBe("ConnectorDeclined")
    if (error._tag === "ConnectorDeclined") {
      expect(error.declineCode).toBe("expired_card")
      expect(error.rawCode).toBe("expired_card")
    }
  })
)

it.effect("times out when the transport never answers", () =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([
      { method: "POST", url: `${stripeApiBase}/payment_intents`, responses: [{ body: "{}" }] }
    ])
    const connector = yield* makeStripeConnector(stripeConfig({ timeoutMs: 1000 }))
    const fiber = yield* connector
      .authorize(authorizeRequest())
      .pipe(Effect.provide(slowClient(mock, "10 seconds")), Effect.forkChild)
    yield* TestClock.adjust("2 seconds")
    const error = yield* Effect.flip(Fiber.join(fiber))
    expect(error._tag).toBe("ConnectorTimeout")
  })
)

it.effect("reports a 5xx as unavailable with its status", () =>
  Effect.gen(function*() {
    const route = paymentIntentRoute({
      status: 503,
      body: JSON.stringify({ error: { type: "api_error", message: "Stripe is down" } })
    })
    const error = yield* raise([route], (connector) => connector.authorize(authorizeRequest()))
    expect(error._tag).toBe("ConnectorUnavailable")
    if (error._tag === "ConnectorUnavailable") {
      expect(error.status).toBe(503)
    }
  })
)

it.effect("reads Retry-After on a rate limit", () =>
  Effect.gen(function*() {
    const route = paymentIntentRoute({
      status: 429,
      headers: { "retry-after": "2" },
      body: JSON.stringify({ error: { type: "rate_limit_error", message: "Too many requests" } })
    })
    const error = yield* raise([route], (connector) => connector.authorize(authorizeRequest()))
    expect(error._tag).toBe("ConnectorRateLimited")
    if (error._tag === "ConnectorRateLimited") {
      expect(error.retryAfterMs).toBe(2000)
    }
  })
)

it.effect("backs off a second when a 429 has no Retry-After", () =>
  Effect.gen(function*() {
    const route = paymentIntentRoute({
      status: 429,
      body: JSON.stringify({ error: { type: "rate_limit_error", message: "Too many requests" } })
    })
    const error = yield* raise([route], (connector) => connector.authorize(authorizeRequest()))
    expect(error._tag).toBe("ConnectorRateLimited")
    if (error._tag === "ConnectorRateLimited") {
      expect(error.retryAfterMs).toBe(1000)
    }
  })
)

it.effect("reports a 401 as an authentication failure", () =>
  Effect.gen(function*() {
    const route = paymentIntentRoute({
      status: 401,
      body: JSON.stringify({
        error: { type: "invalid_request_error", message: "Invalid API Key provided: sk_test_fake" }
      })
    })
    const error = yield* raise([route], (connector) => connector.authorize(authorizeRequest()))
    expect(error._tag).toBe("ConnectorAuthFailed")
  })
)

it.effect("carries the offending parameter of a 400", () =>
  Effect.gen(function*() {
    const route = paymentIntentRoute({
      status: 400,
      body: JSON.stringify({
        error: { type: "invalid_request_error", param: "amount", message: "Amount must be positive." }
      })
    })
    const error = yield* raise([route], (connector) => connector.authorize(authorizeRequest()))
    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("amount")
    }
  })
)

it.effect("reports a malformed 2xx body as an unexpected response", () =>
  Effect.gen(function*() {
    const error = yield* raise([paymentIntentRoute({ status: 200, body: "not json" })], (connector) =>
      connector.authorize(authorizeRequest())
    )
    expect(error._tag).toBe("ConnectorUnexpectedResponse")
    if (error._tag === "ConnectorUnexpectedResponse") {
      expect(error.status).toBe(200)
      expect(error.bodySnippet).toBe("not json")
    }
  })
)

it.effect("refuses a payment method Stripe cannot charge in this adapter", () =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([])
    const connector = yield* makeStripeConnector(config)
    const mobileMoney: PaymentMethod = { _tag: "mobile_money", provider: "mtn", phoneNumber: "+22900000000" }
    const error = yield* Effect.flip(
      connector.authorize(authorizeRequest({ paymentMethod: mobileMoney })).pipe(Effect.provide(mock.layer))
    )
    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("paymentMethod")
    }
    expect(yield* mock.received).toHaveLength(0)
  })
)

it.effect("captures a partial amount and reports what Stripe received", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payment-intent-partial-capture.json")
    const { result, mock } = yield* withStripe(
      [
        {
          method: "POST",
          url: `${stripeApiBase}/payment_intents/pi_fake_zepay/capture`,
          responses: [{ status: 200, body }]
        }
      ],
      (connector) =>
        connector.capture({
          paymentId,
          reference: connectorReference("pi_fake_zepay"),
          amount: usd(600n),
          idempotencyKey: "idem-capture-1"
        })
    )
    expect(result._tag).toBe("captured")
    if (result._tag === "captured") {
      expect(result.amount).toEqual(usd(600n))
      expect(result.rawStatus).toBe("succeeded")
    }
    const received = yield* mock.received
    expect(received[0]?.url).toBe(`${stripeApiBase}/payment_intents/pi_fake_zepay/capture`)
    expect(received[0]?.headers["idempotency-key"]).toBe("idem-capture-1")
    expect(new URLSearchParams(received[0]?.body ?? "").get("amount_to_capture")).toBe("600")
  })
)

it.effect("voids an authorization with a cancel", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payment-intent-canceled.json")
    const { result, mock } = yield* withStripe(
      [
        {
          method: "POST",
          url: `${stripeApiBase}/payment_intents/pi_fake_zepay/cancel`,
          responses: [{ status: 200, body }]
        }
      ],
      (connector) =>
        connector.void({
          paymentId,
          reference: connectorReference("pi_fake_zepay"),
          idempotencyKey: "idem-void-1"
        })
    )
    expect(result._tag).toBe("voided")
    if (result._tag === "voided") {
      expect(result.rawStatus).toBe("canceled")
    }
    const received = yield* mock.received
    expect(received[0]?.method).toBe("POST")
    expect(received[0]?.url).toBe(`${stripeApiBase}/payment_intents/pi_fake_zepay/cancel`)
    expect(received[0]?.headers["idempotency-key"]).toBe("idem-void-1")
  })
)

it.effect("refunds a payment and sends the idempotency key", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("refund-succeeded.json")
    const { result, mock } = yield* withStripe(
      [{ method: "POST", url: `${stripeApiBase}/refunds`, responses: [{ status: 200, body }] }],
      (connector) =>
        connector.refund({
          paymentId,
          refundId,
          reference: connectorReference("pi_fake_zepay"),
          amount: usd(250n),
          idempotencyKey: "idem-refund-1",
          reason: "requested_by_customer"
        })
    )
    expect(result._tag).toBe("refunded")
    if (result._tag === "refunded") {
      expect(result.refundReference).toBe(connectorReference("re_fake_zepay"))
      expect(result.reference).toBe(connectorReference("pi_fake_zepay"))
      expect(result.amount).toEqual(usd(250n))
      expect(result.rawStatus).toBe("succeeded")
    }
    const received = yield* mock.received
    expect(received[0]?.headers["idempotency-key"]).toBe("idem-refund-1")
    const form = new URLSearchParams(received[0]?.body ?? "")
    expect(form.get("payment_intent")).toBe("pi_fake_zepay")
    expect(form.get("amount")).toBe("250")
    expect(form.get("reason")).toBe("requested_by_customer")
    expect(form.get("metadata[zepay_refund_id]")).toBe(refundId)
  })
)

it.effect("reports a failed refund object as a decline", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("refund-failed.json")
    const error = yield* raise([{ method: "POST", url: `${stripeApiBase}/refunds`, responses: [{ status: 200, body }] }], (connector) =>
      connector.refund({
        paymentId,
        refundId,
        reference: connectorReference("pi_fake_zepay"),
        amount: usd(250n),
        idempotencyKey: "idem-refund-2"
      })
    )
    expect(error._tag).toBe("ConnectorDeclined")
    if (error._tag === "ConnectorDeclined") {
      expect(error.declineCode).toBe("expired_card")
      expect(error.rawCode).toBe("expired_or_canceled_card")
    }
  })
)

const syncRows = [
  { name: "payment-intent-requires-capture.json", tag: "authorized" },
  { name: "payment-intent-succeeded.json", tag: "captured" },
  { name: "payment-intent-partial-capture.json", tag: "partially_captured" },
  { name: "payment-intent-requires-action.json", tag: "requires_action" },
  { name: "payment-intent-processing.json", tag: "pending" },
  { name: "payment-intent-canceled.json", tag: "canceled" }
]

it.effect.each(syncRows)("syncs $name as $tag", ({ name, tag }) =>
  Effect.gen(function*() {
    const body = yield* fixtures.text(name)
    const { result, mock } = yield* withStripe(
      [
        {
          method: "GET",
          url: `${stripeApiBase}/payment_intents/pi_fake_zepay?expand[]=balance_transaction`,
          responses: [{ status: 200, body }]
        }
      ],
      (connector) => connector.sync({ reference: connectorReference("pi_fake_zepay") })
    )
    expect(result.status._tag).toBe(tag)
    const received = yield* mock.received
    expect(received[0]?.method).toBe("GET")
    expect(received[0]?.url).toBe(
      `${stripeApiBase}/payment_intents/pi_fake_zepay?expand[]=balance_transaction`
    )
    expect(received[0]?.headers["authorization"]).toBe("Bearer sk_test_fake_zepay")
  })
)

it.effect("reads the fee from the expanded balance transaction", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payment-intent-fee.json")
    const { result } = yield* withStripe(
      [
        {
          method: "GET",
          url: `${stripeApiBase}/payment_intents/pi_fake_zepay?expand[]=balance_transaction`,
          responses: [{ status: 200, body }]
        }
      ],
      (connector) => connector.sync({ reference: connectorReference("pi_fake_zepay") })
    )
    expect(result.fee).toEqual(usd(59n))
  })
)

it.effect("syncs a partially captured intent with both amounts", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payment-intent-partial-capture.json")
    const { result } = yield* withStripe(
      [
        {
          method: "GET",
          url: `${stripeApiBase}/payment_intents/pi_fake_zepay?expand[]=balance_transaction`,
          responses: [{ status: 200, body }]
        }
      ],
      (connector) => connector.sync({ reference: connectorReference("pi_fake_zepay") })
    )
    expect(result.status._tag).toBe("partially_captured")
    if (result.status._tag === "partially_captured") {
      expect(result.status.authorizedAmount).toEqual(usd(1000n))
      expect(result.status.capturedAmount).toEqual(usd(600n))
    }
  })
)

const refundSyncRequest = {
  refundId,
  reference: connectorReference("pi_fake_zepay"),
  refundReference: "re_fake_zepay"
}

const refundSyncRows = [
  { name: "refund-pending.json", tag: "pending" },
  { name: "refund-succeeded.json", tag: "succeeded" }
]

it.effect.each(refundSyncRows)("syncs $name as $tag", ({ name, tag }) =>
  Effect.gen(function*() {
    const body = yield* fixtures.text(name)
    const { mock, result } = yield* withStripe(
      [
        {
          method: "GET",
          url: `${stripeApiBase}/refunds/re_fake_zepay`,
          responses: [{ status: 200, body }]
        }
      ],
      (connector) => connector.syncRefund(refundSyncRequest)
    )
    expect(result._tag).toBe(tag)
    if (result._tag === "succeeded") {
      expect(result.amount).toEqual(usd(250n))
    }
    expect((yield* mock.received)[0]?.method).toBe("GET")
  })
)

it.effect("syncs a failed refund into a decline", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("refund-failed.json")
    const { result } = yield* withStripe(
      [
        {
          method: "GET",
          url: `${stripeApiBase}/refunds/re_fake_zepay`,
          responses: [{ status: 200, body }]
        }
      ],
      (connector) => connector.syncRefund(refundSyncRequest)
    )
    expect(result._tag).toBe("failed")
    if (result._tag === "failed") {
      expect(result.error._tag).toBe("ConnectorDeclined")
      expect(result.rawStatus).toBe("failed")
    }
  })
)

it.effect("treats a refund whose status Stripe left null as pending", () =>
  Effect.gen(function*() {
    const body = JSON.stringify({
      id: "re_fake_zepay",
      status: null,
      amount: 250,
      currency: "usd",
      payment_intent: "pi_fake_zepay",
      failure_reason: null
    })
    const { result } = yield* withStripe(
      [
        {
          method: "GET",
          url: `${stripeApiBase}/refunds/re_fake_zepay`,
          responses: [{ status: 200, body }]
        }
      ],
      (connector) => connector.syncRefund(refundSyncRequest)
    )
    expect(result._tag).toBe("pending")
  })
)

it.effect("refuses an unknown refund reference from the PSP", () =>
  Effect.gen(function*() {
    const route: MockRoute = {
      method: "GET",
      url: `${stripeApiBase}/refunds/re_missing`,
      responses: [
        {
          status: 404,
          body: JSON.stringify({
            error: { type: "invalid_request_error", code: "resource_missing", message: "No such refund" }
          })
        }
      ]
    }
    const error = yield* raise([route], (connector) =>
      connector.syncRefund({ ...refundSyncRequest, refundReference: "re_missing" })
    )
    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("refundReference")
    }
  })
)

it.effect("refuses a refund that belongs to another payment", () =>
  Effect.gen(function*() {
    const body = JSON.stringify({
      id: "re_fake_zepay",
      status: "succeeded",
      amount: 250,
      currency: "usd",
      payment_intent: "pi_other_payment",
      failure_reason: null
    })
    const route: MockRoute = {
      method: "GET",
      url: `${stripeApiBase}/refunds/re_fake_zepay`,
      responses: [{ status: 200, body }]
    }
    const error = yield* raise([route], (connector) => connector.syncRefund(refundSyncRequest))
    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("reference")
    }
  })
)

const signed = (rawBody: string, timestampSeconds: number, secret = config.webhookSecret): WebhookRequest => ({
  rawBody,
  headers: { "stripe-signature": `t=${timestampSeconds},v1=${signStripeWebhook(secret, timestampSeconds, rawBody)}` }
})

it.effect("accepts a signed payment_intent event and normalizes it", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("webhook-payment-intent-succeeded.json")
    yield* TestClock.setTime(eventCreatedMillis)
    const request = signed(body, eventCreatedSeconds)
    yield* verifyWebhook(request)
    const parsed = yield* parseWebhook(request)
    expect(parsed._tag).toBe("payment")
    if (parsed._tag === "payment") {
      expect(parsed.eventId).toBe("evt_fake_succeeded")
      expect(parsed.rawType).toBe("payment_intent.succeeded")
      expect(parsed.reference).toBe(connectorReference("pi_fake_zepay"))
      expect(parsed.status._tag).toBe("captured")
      if (parsed.status._tag === "captured") {
        expect(parsed.status.amount).toEqual(usd(1000n))
      }
    }
  })
)

it.effect("turns a payment_intent failure into a declined status", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("webhook-payment-intent-failed.json")
    yield* TestClock.setTime(eventCreatedMillis)
    const parsed = yield* parseWebhook(signed(body, eventCreatedSeconds))
    expect(parsed._tag).toBe("payment")
    if (parsed._tag === "payment") {
      expect(parsed.status._tag).toBe("declined")
      if (parsed.status._tag === "declined") {
        expect(parsed.status.declineCode).toBe("insufficient_funds")
        expect(parsed.status.rawCode).toBe("insufficient_funds")
      }
    }
  })
)

it.effect("parses a refund webhook", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("webhook-refund-updated.json")
    yield* TestClock.setTime(eventCreatedMillis)
    const parsed = yield* parseWebhook(signed(body, eventCreatedSeconds))
    expect(parsed._tag).toBe("refund")
    if (parsed._tag === "refund") {
      expect(parsed.eventId).toBe("evt_fake_refund_updated")
      expect(parsed.reference).toBe(connectorReference("re_fake_zepay"))
      expect(parsed.paymentReference).toBe(connectorReference("pi_fake_zepay"))
      expect(parsed.status).toBe("succeeded")
      expect(parsed.amount).toEqual(usd(250n))
    }
  })
)

it.effect("rejects a signed body whose event type this adapter does not normalize", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("webhook-customer-created.json")
    yield* TestClock.setTime(eventCreatedMillis)
    const error = yield* Effect.flip(parseWebhook(signed(body, eventCreatedSeconds)))
    expect(error._tag).toBe("ConnectorUnexpectedResponse")
  })
)

const rejectedHeaders = [
  { label: "a tampered body", mutate: (request: WebhookRequest): WebhookRequest => ({ ...request, rawBody: `${request.rawBody} ` }) },
  {
    label: "a foreign secret",
    mutate: (request: WebhookRequest): WebhookRequest => ({
      ...request,
      headers: { "stripe-signature": `t=${eventCreatedSeconds},v1=${signStripeWebhook("whsec_other", eventCreatedSeconds, request.rawBody)}` }
    })
  },
  { label: "a missing signature", mutate: (request: WebhookRequest): WebhookRequest => ({ ...request, headers: {} }) },
  {
    label: "a header without v1",
    mutate: (request: WebhookRequest): WebhookRequest => ({
      ...request,
      headers: { "stripe-signature": `t=${eventCreatedSeconds}` }
    })
  },
  {
    label: "a non-hex signature",
    mutate: (request: WebhookRequest): WebhookRequest => ({
      ...request,
      headers: { "stripe-signature": `t=${eventCreatedSeconds},v1=not-hex` }
    })
  },
  { label: "a malformed header", mutate: (request: WebhookRequest): WebhookRequest => ({ ...request, headers: { "stripe-signature": "garbage" } }) }
]

it.effect.each(rejectedHeaders)("rejects $label", ({ mutate }) =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("webhook-payment-intent-succeeded.json")
    yield* TestClock.setTime(eventCreatedMillis)
    const error = yield* Effect.flip(verifyWebhook(mutate(signed(body, eventCreatedSeconds))))
    expect(error._tag).toBe("ConnectorAuthFailed")
  })
)

it.effect("rejects a signature older than the tolerance window", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("webhook-payment-intent-succeeded.json")
    yield* TestClock.setTime(eventCreatedMillis + 3600 * 1000)
    const error = yield* Effect.flip(verifyWebhook(signed(body, eventCreatedSeconds)))
    expect(error._tag).toBe("ConnectorAuthFailed")
  })
)

it.effect("accepts a v1 entry alongside a debug entry and an extra signature", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("webhook-payment-intent-succeeded.json")
    yield* TestClock.setTime(eventCreatedMillis)
    const good = signStripeWebhook(config.webhookSecret, eventCreatedSeconds, body)
    const request: WebhookRequest = {
      rawBody: body,
      headers: {
        "stripe-signature": `t=${eventCreatedSeconds},v0=deadbeef,v1=00ff,payload=a25aefc6,v1=${good}`
      }
    }
    yield* verifyWebhook(request)
  })
)

it.effect("declares the capabilities routing reads", () =>
  Effect.gen(function*() {
    const connector = yield* makeStripeConnector(config)
    expect(connector.capabilities.connector).toBe("stripe")
    expect(connector.capabilities.methods).toEqual(["card"])
    expect(connector.capabilities.currencies).toContain("USD")
    expect(connector.capabilities.countries).toContain("US")
    expect(connector.capabilities.webhook).toBe("hmac_sha256")
    expect(connector.capabilities.partialCapture).toBe(true)
    expect(connector.capabilities.partialRefund).toBe(true)
    expect(connector.capabilities.multipleCapture).toBe(false)
    expect(connector.capabilities.voidAuthorization).toBe(true)
    expect(connector.capabilities.sync).toBe(true)
  })
)
