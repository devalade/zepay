import { it, expect } from "@effect/vitest"
import { Effect, Layer, Result, Schema } from "effect"
import type { ConnectorError, DeclineCode, Money } from "@zepay/domain"
import { makeMoney, Timestamp } from "@zepay/domain"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { connectorReference } from "../src/protocol.ts"
import type { AuthorizeRequest, ConnectorCapabilities } from "../src/protocol.ts"
import type { ConnectorShape } from "../src/Connector.ts"
import type { RecordedRequest, MockRoute } from "../src/testkit/http.ts"
import { makeMockHttpClient } from "../src/testkit/http.ts"
import { makeNodeFixtureLoader } from "../src/testkit/node.ts"
import {
  adyenDeclineRows,
  adyenDefaults,
  adyenDefinition,
  declineCodeOf,
  makeAdyenConnector,
  signAdyenNotificationItem,
  verifyAdyenNotification
} from "../src/adyen/index.ts"
import type { AdyenConfig } from "../src/adyen/index.ts"
import { adyenPrefixOf } from "../src/adyen/config.ts"
import { decodeAdyenNotification } from "../src/adyen/webhook.ts"
import { AdyenPaymentRequest } from "../src/adyen/wire.ts"
import { card, connectorAccountId, offlineHttp, paymentId, plainToken, refundId } from "./support.ts"

const base = "https://checkout-test.adyen.com/v71"
const apiKey = "test-api-key"
const merchantAccount = "ZepayTestECOM"
const hmacKey = "44782DEF547AAA06C910C43932B1EB0C71FC68D9D0C057550C48EC2ACF6BA056"
const paymentReference = "8836187412345678"

const config: AdyenConfig = { ...adyenDefaults, apiKey, merchantAccount, hmacKey }

const fixtures = makeNodeFixtureLoader(`${import.meta.dirname}/fixtures/adyen`)

const eur = (amount: bigint): Money => makeMoney(amount, "EUR")

const authRequest = (overrides: Partial<AuthorizeRequest>): AuthorizeRequest => ({
  paymentId,
  connectorAccountId,
  amount: eur(1000n),
  captureMode: "automatic",
  paymentMethod: card(plainToken),
  idempotencyKey: "attempt-1",
  metadata: {},
  ...overrides
})

const observe = <A, E>(
  routes: ReadonlyArray<MockRoute>,
  use: (connector: ConnectorShape) => Effect.Effect<A, E, HttpClient.HttpClient>
): Effect.Effect<{
  readonly outcome: Result.Result<A, E>
  readonly requests: ReadonlyArray<RecordedRequest>
}> =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient(routes)
    const connector = yield* makeAdyenConnector(config)
    const outcome = yield* Effect.result(use(connector).pipe(Effect.provide(mock.layer)))
    return { outcome, requests: yield* mock.received }
  })

const withConnector = <A, E>(
  use: (connector: ConnectorShape) => Effect.Effect<A, E, HttpClient.HttpClient>
): Effect.Effect<A, E> =>
  Effect.gen(function*() {
    const connector = yield* makeAdyenConnector(config)
    return yield* use(connector).pipe(Effect.provide(offlineHttp))
  })

const successOf = <A>(outcome: Result.Result<A, unknown>): A => {
  if (Result.isSuccess(outcome)) {
    return outcome.success
  }
  return expect.fail(`expected success, got ${String(outcome.failure)}`)
}

const failureOf = <A>(outcome: Result.Result<A, ConnectorError>): ConnectorError => {
  if (Result.isFailure(outcome)) {
    return outcome.failure
  }
  return expect.fail("expected a failure")
}

const sentPaymentOf = (request: RecordedRequest | undefined): AdyenPaymentRequest => {
  if (request === undefined) {
    return expect.fail("the adapter sent no request")
  }
  return Schema.decodeUnknownSync(Schema.fromJsonString(AdyenPaymentRequest))(request.body)
}

const headerOf = (request: RecordedRequest | undefined, name: string): string | undefined =>
  request === undefined ? undefined : request.headers[name]

it.effect("declares card and redirect capabilities without claiming a status lookup", () =>
  Effect.gen(function*() {
    const connector = yield* makeAdyenConnector(config)
    const capabilities: ConnectorCapabilities = connector.capabilities
    expect(capabilities.connector).toBe("adyen")
    expect(capabilities.methods).toEqual(["card", "wallet_redirect"])
    expect(capabilities.webhook).toBe("hmac_sha256")
    expect(capabilities.captureModes).toEqual(["automatic", "manual"])
    expect(capabilities.sync).toBe(false)
    expect(capabilities.currencies).toContain("EUR")
    expect(capabilities.countries).toContain("US")
    expect(capabilities.countries).not.toContain("NG")
  }))

it.effect("authorizes a card, signs the request and records the psP reference", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payments-authorized.json")
    const { outcome, requests } = yield* observe(
      [{ method: "POST", url: `${base}/payments`, responses: [{ status: 200, body }] }],
      (connector) => connector.authorize(authRequest({}))
    )
    const result = successOf(outcome)
    expect(result._tag).toBe("authorized")
    if (result._tag === "authorized") {
      expect(result.reference).toBe(paymentReference)
      expect(result.amount).toEqual(eur(1000n))
      expect(result.rawStatus).toBe("Authorised")
      expect(result.captured).toBe(true)
      expect(result.pending).toBeUndefined()
    }
    expect(requests).toHaveLength(1)
    expect(requests[0]?.method).toBe("POST")
    expect(requests[0]?.url).toBe(`${base}/payments`)
    expect(headerOf(requests[0], "x-api-key")).toBe(apiKey)
    expect(headerOf(requests[0], "idempotency-key")).toBe("attempt-1")
    expect(headerOf(requests[0], "content-type")).toContain("application/json")
    const sent = sentPaymentOf(requests[0])
    expect(sent.amount).toEqual({ currency: "EUR", value: 1000 })
    expect(sent.reference).toBe(paymentId)
    expect(sent.merchantAccount).toBe(merchantAccount)
    expect(sent.paymentMethod).toEqual({ type: "scheme", storedPaymentMethodId: plainToken })
    expect(sent.captureDelayHours).toBe(0)
  }))

it.effect("leaves captureDelayHours out for a manual capture", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payments-authorized.json")
    const { requests, outcome } = yield* observe(
      [{ method: "POST", url: `${base}/payments`, responses: [{ status: 200, body }] }],
      (connector) => connector.authorize(authRequest({ captureMode: "manual" }))
    )
    expect(sentPaymentOf(requests[0]).captureDelayHours).toBeUndefined()
    const result = successOf(outcome)
    expect(result._tag).toBe("authorized")
    if (result._tag === "authorized") {
      expect(result.captured).toBeUndefined()
      expect(result.pending).toBeUndefined()
    }
  }))

it.effect("declines a refusal with the mapped domain code and the raw values", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payments-declined.json")
    const { outcome } = yield* observe(
      [{ method: "POST", url: `${base}/payments`, responses: [{ status: 200, body }] }],
      (connector) => connector.authorize(authRequest({}))
    )
    const error = failureOf(outcome)
    expect(error._tag).toBe("ConnectorDeclined")
    if (error._tag === "ConnectorDeclined") {
      expect(error.declineCode).toBe("insufficient_funds")
      expect(error.rawCode).toBe("12")
      expect(error.rawMessage).toBe("Not enough balance")
    }
  }))

it.effect("maps a redirect result to a redirect_to_url action", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payments-redirect.json")
    const { outcome } = yield* observe(
      [{ method: "POST", url: `${base}/payments`, responses: [{ status: 200, body }] }],
      (connector) =>
        connector.authorize(authRequest({ returnUrl: "https://merchant.test/return" }))
    )
    const result = successOf(outcome)
    expect(result._tag).toBe("requires_action")
    if (result._tag === "requires_action") {
      expect(result.nextAction._tag).toBe("redirect_to_url")
      if (result.nextAction._tag === "redirect_to_url") {
        expect(result.nextAction.url).toBe(
          "https://checkoutshopper-test.adyen.com/checkoutshopper/threeDS2/redirect"
        )
        expect(result.nextAction.returnUrl).toBe("https://merchant.test/return")
      }
      expect(result.rawStatus).toBe("RedirectShopper")
    }
  }))

it.effect("maps a 3-D Secure challenge to a requires_action result", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payments-challenge.json")
    const { outcome } = yield* observe(
      [{ method: "POST", url: `${base}/payments`, responses: [{ status: 200, body }] }],
      (connector) => connector.authorize(authRequest({}))
    )
    const result = successOf(outcome)
    expect(result._tag).toBe("requires_action")
    if (result._tag === "requires_action") {
      expect(result.nextAction._tag).toBe("display_otp")
      if (result.nextAction._tag === "display_otp") {
        expect(result.nextAction.message).toContain("threeDS2Challenge")
      }
    }
  }))

it.effect("reports an accepted but unprocessed payment as pending", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payments-pending.json")
    const { outcome } = yield* observe(
      [{ method: "POST", url: `${base}/payments`, responses: [{ status: 200, body }] }],
      (connector) => connector.authorize(authRequest({}))
    )
    const result = successOf(outcome)
    expect(result._tag).toBe("authorized")
    if (result._tag === "authorized") {
      expect(result.pending).toBe(true)
      expect(result.captured).toBeUndefined()
      expect(result.rawStatus).toBe("Received")
      expect(result.reference).toBe(paymentReference)
    }
  }))

it.effect("records the pending status so sync agrees with the authorize result", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payments-pending.json")
    const { outcome } = yield* observe(
      [{ method: "POST", url: `${base}/payments`, responses: [{ status: 200, body }] }],
      (connector) =>
        Effect.gen(function*() {
          yield* connector.authorize(authRequest({}))
          return yield* connector.sync({ reference: connectorReference(paymentReference) })
        })
    )
    const sync = successOf(outcome)
    expect(sync.status._tag).toBe("pending")
  }))

it.effect("maps an HTTP 402 body to a decline", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("payments-402-declined.json")
    const { outcome } = yield* observe(
      [{ method: "POST", url: `${base}/payments`, responses: [{ status: 402, body }] }],
      (connector) => connector.authorize(authRequest({}))
    )
    const error = failureOf(outcome)
    expect(error._tag).toBe("ConnectorDeclined")
    if (error._tag === "ConnectorDeclined") {
      expect(error.declineCode).toBe("insufficient_funds")
      expect(error.rawCode).toBe("12")
    }
  }))

it.effect("maps a 503 to ConnectorUnavailable with its status", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("error-service-503.json")
    const { outcome } = yield* observe(
      [{ method: "POST", url: `${base}/payments`, responses: [{ status: 503, body }] }],
      (connector) => connector.authorize(authRequest({}))
    )
    const error = failureOf(outcome)
    expect(error._tag).toBe("ConnectorUnavailable")
    if (error._tag === "ConnectorUnavailable") {
      expect(error.status).toBe(503)
    }
  }))

it.effect("reads Retry-After into ConnectorRateLimited", () =>
  Effect.gen(function*() {
    const { outcome } = yield* observe(
      [
        {
          method: "POST",
          url: `${base}/payments`,
          responses: [{ status: 429, headers: { "retry-after": "2" }, body: "" }]
        }
      ],
      (connector) => connector.authorize(authRequest({}))
    )
    const error = failureOf(outcome)
    expect(error._tag).toBe("ConnectorRateLimited")
    if (error._tag === "ConnectorRateLimited") {
      expect(error.retryAfterMs).toBe(2000)
    }
  }))

it.effect("maps a rejected API key to ConnectorAuthFailed", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("error-service-401.json")
    const { outcome } = yield* observe(
      [{ method: "POST", url: `${base}/payments`, responses: [{ status: 401, body }] }],
      (connector) => connector.authorize(authRequest({}))
    )
    expect(failureOf(outcome)._tag).toBe("ConnectorAuthFailed")
  }))

it.effect("maps a validation error to ConnectorInvalidRequest", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("error-service-422.json")
    const { outcome } = yield* observe(
      [{ method: "POST", url: `${base}/payments`, responses: [{ status: 422, body }] }],
      (connector) => connector.authorize(authRequest({}))
    )
    expect(failureOf(outcome)._tag).toBe("ConnectorInvalidRequest")
  }))

it.effect("maps an unparseable success body to ConnectorUnexpectedResponse", () =>
  Effect.gen(function*() {
    const { outcome } = yield* observe(
      [{ method: "POST", url: `${base}/payments`, responses: [{ status: 200, body: "not json" }] }],
      (connector) => connector.authorize(authRequest({}))
    )
    const error = failureOf(outcome)
    expect(error._tag).toBe("ConnectorUnexpectedResponse")
    if (error._tag === "ConnectorUnexpectedResponse") {
      expect(error.bodySnippet).toBe("not json")
    }
  }))

it.effect("rejects a payment method Adyen is not configured for, without a call", () =>
  Effect.gen(function*() {
    const { outcome, requests } = yield* observe([], (connector) =>
      connector.authorize(
        authRequest({
          paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "+22900000000" }
        })
      )
    )
    const error = failureOf(outcome)
    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("paymentMethod")
    }
    expect(requests).toHaveLength(0)
  }))

it.effect("captures a payment and reports a full capture on sync", () =>
  Effect.gen(function*() {
    const authorized = yield* fixtures.text("payments-authorized.json")
    const captured = yield* fixtures.text("captures-full-received.json")
    const { outcome, requests } = yield* observe(
      [
        { method: "POST", url: `${base}/payments`, responses: [{ status: 200, body: authorized }] },
        {
          method: "POST",
          url: new RegExp(`/v71/payments/${paymentReference}/captures$`),
          responses: [{ status: 201, body: captured }]
        }
      ],
      (connector) =>
        Effect.gen(function*() {
          yield* connector.authorize(authRequest({}))
          const capture = yield* connector.capture({
            paymentId,
            reference: connectorReference(paymentReference),
            amount: eur(1000n),
            idempotencyKey: "capture-1"
          })
          const sync = yield* connector.sync({ reference: connectorReference(paymentReference) })
          return { capture, sync }
        })
    )
    const result = successOf(outcome)
    expect(result.capture._tag).toBe("captured")
    expect(result.capture.rawStatus).toBe("received")
    expect(result.sync.status._tag).toBe("captured")
    expect(requests).toHaveLength(2)
    expect(requests[1]?.url).toBe(`${base}/payments/${paymentReference}/captures`)
    expect(headerOf(requests[1], "idempotency-key")).toBe("capture-1")
    expect(requests[1]?.body).toContain('"value":1000')
    expect(requests[1]?.body).toContain(`"reference":"${paymentId}-capture"`)
  }))

it.effect("reports a partial capture with both amounts on sync", () =>
  Effect.gen(function*() {
    const authorized = yield* fixtures.text("payments-authorized.json")
    const captured = yield* fixtures.text("captures-received.json")
    const { outcome } = yield* observe(
      [
        { method: "POST", url: `${base}/payments`, responses: [{ status: 200, body: authorized }] },
        {
          method: "POST",
          url: new RegExp(`/v71/payments/${paymentReference}/captures$`),
          responses: [{ status: 201, body: captured }]
        }
      ],
      (connector) =>
        Effect.gen(function*() {
          yield* connector.authorize(authRequest({}))
          yield* connector.capture({
            paymentId,
            reference: connectorReference(paymentReference),
            amount: eur(400n),
            idempotencyKey: "capture-1"
          })
          return yield* connector.sync({ reference: connectorReference(paymentReference) })
        })
    )
    const sync = successOf(outcome)
    expect(sync.status._tag).toBe("partially_captured")
    if (sync.status._tag === "partially_captured") {
      expect(sync.status.authorizedAmount).toEqual(eur(1000n))
      expect(sync.status.capturedAmount).toEqual(eur(400n))
    }
  }))

it.effect("voids an authorization and reports it canceled on sync", () =>
  Effect.gen(function*() {
    const authorized = yield* fixtures.text("payments-authorized.json")
    const canceled = yield* fixtures.text("cancels-received.json")
    const { outcome, requests } = yield* observe(
      [
        { method: "POST", url: `${base}/payments`, responses: [{ status: 200, body: authorized }] },
        {
          method: "POST",
          url: new RegExp(`/v71/payments/${paymentReference}/cancels$`),
          responses: [{ status: 201, body: canceled }]
        }
      ],
      (connector) =>
        Effect.gen(function*() {
          yield* connector.authorize(authRequest({}))
          const voided = yield* connector.void({
            paymentId,
            reference: connectorReference(paymentReference),
            idempotencyKey: "void-1"
          })
          const sync = yield* connector.sync({ reference: connectorReference(paymentReference) })
          return { voided, sync }
        })
    )
    const result = successOf(outcome)
    expect(result.voided._tag).toBe("voided")
    expect(result.sync.status._tag).toBe("canceled")
    expect(requests[1]?.url).toBe(`${base}/payments/${paymentReference}/cancels`)
    expect(requests[1]?.body).toContain(`"reference":"${paymentId}-cancel"`)
  }))

it.effect("refunds a payment and leaves the refund pending until a webhook settles it", () =>
  Effect.gen(function*() {
    const refunded = yield* fixtures.text("refunds-received.json")
    const settled = yield* fixtures.text("webhook-refund.json")
    const { outcome, requests } = yield* observe(
      [
        {
          method: "POST",
          url: new RegExp(`/v71/payments/${paymentReference}/refunds$`),
          responses: [{ status: 201, body: refunded }]
        }
      ],
      (connector) =>
        Effect.gen(function*() {
          const result = yield* connector.refund({
            paymentId,
            refundId,
            reference: connectorReference(paymentReference),
            amount: eur(1000n),
            idempotencyKey: "refund-1"
          })
          const pending = yield* connector.syncRefund({
            refundId,
            reference: connectorReference(paymentReference),
            refundReference: result.refundReference
          })
          yield* connector.parseWebhook({ rawBody: settled, headers: {} })
          const succeeded = yield* connector.syncRefund({
            refundId,
            reference: connectorReference(paymentReference),
            refundReference: result.refundReference
          })
          return { result, pending, succeeded }
        })
    )
    const value = successOf(outcome)
    expect(value.result._tag).toBe("refunded")
    expect(value.result.refundReference).toBe("9916178945123456")
    expect(value.result.rawStatus).toBe("received")
    expect(value.pending._tag).toBe("pending")
    expect(value.succeeded._tag).toBe("succeeded")
    if (value.succeeded._tag === "succeeded") {
      expect(value.succeeded.amount).toEqual(eur(1000n))
      expect(value.succeeded.rawStatus).toBe("REFUND")
    }
    expect(requests[0]?.url).toBe(`${base}/payments/${paymentReference}/refunds`)
    expect(headerOf(requests[0], "idempotency-key")).toBe("refund-1")
    expect(requests[0]?.body).toContain(`"reference":"${refundId}"`)
    expect(requests[0]?.body).toContain('"value":1000')
  }))

it.effect("records a failed refund from its webhook", () =>
  Effect.gen(function*() {
    const refunded = yield* fixtures.text("refunds-received.json")
    const failed = yield* fixtures.text("webhook-refund-failed.json")
    const { outcome } = yield* observe(
      [
        {
          method: "POST",
          url: new RegExp(`/v71/payments/${paymentReference}/refunds$`),
          responses: [{ status: 201, body: refunded }]
        }
      ],
      (connector) =>
        Effect.gen(function*() {
          const result = yield* connector.refund({
            paymentId,
            refundId,
            reference: connectorReference(paymentReference),
            amount: eur(1000n),
            idempotencyKey: "refund-1"
          })
          const event = yield* connector.parseWebhook({ rawBody: failed, headers: {} })
          const status = yield* connector.syncRefund({
            refundId,
            reference: connectorReference(paymentReference),
            refundReference: result.refundReference
          })
          return { event, status }
        })
    )
    const value = successOf(outcome)
    expect(value.event._tag).toBe("refund")
    if (value.event._tag === "refund") {
      expect(value.event.status).toBe("failed")
      expect(value.event.paymentReference).toBe(paymentReference)
    }
    expect(value.status._tag).toBe("failed")
    if (value.status._tag === "failed") {
      expect(value.status.error._tag).toBe("ConnectorDeclined")
      expect(value.status.rawStatus).toBe("REFUND_FAILED")
    }
  }))

it.effect("fails a sync or a refund sync whose reference it never saw", () =>
  Effect.gen(function*() {
    const missing = yield* observe([], (connector) =>
      Effect.gen(function*() {
        const sync = yield* Effect.result(connector.sync({ reference: connectorReference("unknown") }))
        const refundSync = yield* Effect.result(
          connector.syncRefund({
            refundId,
            reference: connectorReference("unknown"),
            refundReference: "unknown-refund"
          })
        )
        return { sync, refundSync }
      })
    )
    const value = successOf(missing.outcome)
    expect(failureOf(value.sync)._tag).toBe("ConnectorInvalidRequest")
    expect(failureOf(value.refundSync)._tag).toBe("ConnectorInvalidRequest")
    if (Result.isFailure(value.refundSync) && value.refundSync.failure._tag === "ConnectorInvalidRequest") {
      expect(value.refundSync.failure.field).toBe("refundReference")
    }
  }))

it.effect("verifies and parses the published Adyen HMAC example", () =>
  withConnector((connector) =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook-authorisation-docs.json")
      yield* connector.verifyWebhook({ rawBody, headers: {} })
      const event = yield* connector.parseWebhook({ rawBody, headers: {} })
      expect(event._tag).toBe("payment")
      if (event._tag === "payment") {
        expect(event.eventId).toBe("7914073381342284:AUTHORISATION")
        expect(event.rawType).toBe("AUTHORISATION")
        expect(event.reference).toBe("7914073381342284")
        expect(event.status._tag).toBe("authorized")
        if (event.status._tag === "authorized") {
          expect(event.status.amount).toEqual(makeMoney(1130n, "EUR"))
        }
        expect(Schema.encodeSync(Timestamp)(event.occurredAt)).toBe("2019-05-06T15:15:34.121Z")
      }
    })
  ))

it.effect("parses a declined authorisation webhook into the mapped decline code", () =>
  withConnector((connector) =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook-authorisation-declined.json")
      const event = yield* connector.parseWebhook({ rawBody, headers: {} })
      expect(event._tag).toBe("payment")
      if (event._tag === "payment") {
        expect(event.status._tag).toBe("declined")
        if (event.status._tag === "declined") {
          expect(event.status.declineCode).toBe("insufficient_funds")
          expect(event.status.rawCode).toBe("Not enough balance")
        }
      }
    })
  ))

it.effect("parses a capture webhook into a captured status", () =>
  withConnector((connector) =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook-capture.json")
      const event = yield* connector.parseWebhook({ rawBody, headers: {} })
      expect(event._tag).toBe("payment")
      if (event._tag === "payment") {
        expect(event.status._tag).toBe("captured")
        if (event.status._tag === "captured") {
          expect(event.status.amount).toEqual(eur(400n))
        }
      }
    })
  ))

it.effect("rejects a tampered body, a wrong secret and a missing signature", () =>
  withConnector((connector) =>
    Effect.gen(function*() {
      const original = yield* fixtures.text("webhook-refund.json")
      const tampered = original.replace('"value": 1000', '"value": 1001')
      const unsigned = original.replace(/"hmacSignature": "[^"]*"/, '"other": "x"')
      const wrongSecret = yield* makeAdyenConnector({ ...config, hmacKey: "00FF00FF" })

      const tamperedVerify = yield* Effect.result(connector.verifyWebhook({ rawBody: tampered, headers: {} }))
      const wrongVerify = yield* Effect.result(
        wrongSecret.verifyWebhook({ rawBody: original, headers: {} }).pipe(Effect.provide(offlineHttp))
      )
      const missingVerify = yield* Effect.result(connector.verifyWebhook({ rawBody: unsigned, headers: {} }))
      const tamperedParse = yield* Effect.result(connector.parseWebhook({ rawBody: tampered, headers: {} }))

      expect(failureOf(tamperedVerify)._tag).toBe("ConnectorAuthFailed")
      expect(failureOf(wrongVerify)._tag).toBe("ConnectorAuthFailed")
      expect(failureOf(missingVerify)._tag).toBe("ConnectorAuthFailed")
      expect(failureOf(tamperedParse)._tag).toBe("ConnectorAuthFailed")
    })
  ))

it.effect("rejects an event it cannot name and a batch it cannot carry", () =>
  withConnector((connector) =>
    Effect.gen(function*() {
      const unknown = yield* fixtures.text("webhook-unknown-event.json")
      const batch = yield* fixtures.text("webhook-two-items.json")
      const unknownOutcome = yield* Effect.result(connector.parseWebhook({ rawBody: unknown, headers: {} }))
      const batchOutcome = yield* Effect.result(connector.parseWebhook({ rawBody: batch, headers: {} }))
      expect(failureOf(unknownOutcome)._tag).toBe("ConnectorUnexpectedResponse")
      expect(failureOf(batchOutcome)._tag).toBe("ConnectorUnexpectedResponse")
    })
  ))

it.effect("rejects a body that is not an Adyen notification", () =>
  withConnector((connector) =>
    Effect.gen(function*() {
      const outcome = yield* Effect.result(connector.verifyWebhook({ rawBody: "{}", headers: {} }))
      expect(failureOf(outcome)._tag).toBe("ConnectorUnexpectedResponse")
    })
  ))

it.effect("rejects a notification with no items", () =>
  withConnector((connector) =>
    Effect.gen(function*() {
      const outcome = yield* Effect.result(
        connector.verifyWebhook({ rawBody: '{"notificationItems":[]}', headers: {} })
      )
      expect(failureOf(outcome)._tag).toBe("ConnectorAuthFailed")
    })
  ))

it.live("times out instead of hanging on a slow PSP", () =>
  Effect.gen(function*() {
    const authorized = yield* fixtures.text("payments-authorized.json")
    const slow = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.map(Effect.sleep("50 millis"), () =>
          HttpClientResponse.fromWeb(request, new Response(authorized, { status: 200 }))
        )
      )
    )
    const connector = yield* makeAdyenConnector({ ...config, timeoutMs: 1 })
    const outcome = yield* Effect.result(connector.authorize(authRequest({})).pipe(Effect.provide(slow)))
    expect(failureOf(outcome)._tag).toBe("ConnectorTimeout")
  }))

it.effect("maps a transport failure to ConnectorUnavailable with no HTTP status", () =>
  Effect.gen(function*() {
    const offline = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.fail(new HttpClientError.HttpClientError({ reason: new HttpClientError.TransportError({ request }) }))
      )
    )
    const connector = yield* makeAdyenConnector(config)
    const outcome = yield* Effect.result(connector.authorize(authRequest({})).pipe(Effect.provide(offline)))
    const error = failureOf(outcome)
    expect(error._tag).toBe("ConnectorUnavailable")
    if (error._tag === "ConnectorUnavailable") {
      expect(error.status).toBe(0)
    }
  }))

const declineCases: ReadonlyArray<{ readonly reason: string; readonly code: DeclineCode }> = [
  { reason: "Refused", code: "generic_decline" },
  { reason: "Referral", code: "generic_decline" },
  { reason: "Acquirer Error", code: "processing_error" },
  { reason: "Blocked Card", code: "do_not_honor" },
  { reason: "Expired Card", code: "expired_card" },
  { reason: "Invalid Amount", code: "processing_error" },
  { reason: "Invalid Card Number", code: "card_not_supported" },
  { reason: "Issuer Unavailable", code: "processing_error" },
  { reason: "Not supported", code: "card_not_supported" },
  { reason: "3D Not Authenticated", code: "authentication_required" },
  { reason: "Not enough balance", code: "insufficient_funds" },
  { reason: "Acquirer Fraud", code: "fraud_suspected" },
  { reason: "Cancelled", code: "generic_decline" },
  { reason: "Shopper Cancelled", code: "generic_decline" },
  { reason: "Invalid Pin", code: "generic_decline" },
  { reason: "Pin tries exceeded", code: "generic_decline" },
  { reason: "Pin validation not possible", code: "generic_decline" },
  { reason: "FRAUD", code: "fraud_suspected" },
  { reason: "Not Submitted", code: "processing_error" },
  { reason: "FRAUD-CANCELLED", code: "fraud_suspected" },
  { reason: "Transaction Not Permitted", code: "do_not_honor" },
  { reason: "CVC Declined", code: "incorrect_cvc" },
  { reason: "Restricted Card", code: "do_not_honor" },
  { reason: "Revocation Of Auth", code: "generic_decline" },
  { reason: "Declined Non Generic", code: "do_not_honor" },
  { reason: "Withdrawal amount exceeded", code: "limit_exceeded" },
  { reason: "Withdrawal count exceeded", code: "limit_exceeded" },
  { reason: "Issuer Suspected Fraud", code: "fraud_suspected" },
  { reason: "AVS Declined", code: "generic_decline" },
  { reason: "Card requires online pin", code: "authentication_required" },
  { reason: "No checking account available on Card", code: "card_not_supported" },
  { reason: "No savings account available on Card", code: "card_not_supported" },
  { reason: "Mobile pin required", code: "authentication_required" },
  { reason: "Contactless fallback", code: "generic_decline" },
  { reason: "Authentication required", code: "authentication_required" },
  { reason: "RReq not received from DS", code: "processing_error" },
  { reason: "Current AID is in Penalty Box", code: "processing_error" },
  { reason: "CVM Required Restart Payment", code: "generic_decline" },
  { reason: "3DS Authentication Error", code: "processing_error" },
  { reason: "Transaction blocked by Adyen to prevent excessive retry fees", code: "do_not_honor" },
  { reason: "Token Revoked", code: "card_not_supported" },
  { reason: "Internal Error", code: "processing_error" },
  { reason: "Invalid CVC", code: "incorrect_cvc" },
  { reason: "Lost card", code: "lost_or_stolen" },
  { reason: "Stolen card", code: "lost_or_stolen" },
  { reason: "Unsupported currency", code: "currency_not_supported" },
  { reason: "Currency not supported", code: "currency_not_supported" }
]

it.effect.each(declineCases)("maps $reason to $code", (row) =>
  Effect.sync(() => {
    expect(declineCodeOf({ resultCode: "Refused", refusalReason: row.reason })).toBe(row.code)
  })
)

it.effect("falls back for an unmapped reason and for a numeric-only refusal code", () =>
  Effect.sync(() => {
    expect(declineCodeOf({ resultCode: "Refused", refusalReason: "Something new from Adyen" })).toBe(
      "generic_decline"
    )
    expect(declineCodeOf({ resultCode: "Error", refusalReason: "Something new from Adyen" })).toBe(
      "processing_error"
    )
    expect(declineCodeOf({ resultCode: "Refused", refusalReasonCode: 12 })).toBe("insufficient_funds")
    expect(declineCodeOf({ resultCode: "Error" })).toBe("processing_error")
  }))

it("has a test row for every mapped reason", () => {
  const covered = new Set(declineCases.map((row) => row.reason.toLowerCase()))
  const mapped = new Set(adyenDeclineRows.map((row) => row.reason))
  expect([...mapped].filter((reason) => !covered.has(reason))).toEqual([])
  expect([...covered].filter((reason) => !mapped.has(reason))).toEqual([])
})

it.effect("signs the documented payload the same way Adyen does", () =>
  Effect.gen(function*() {
    const rawBody = yield* fixtures.text("webhook-authorisation-docs.json")
    const notification = decodeAdyenNotification(rawBody)
    if (notification._tag === "None") {
      return expect.fail("fixture did not decode")
    }
    const item = notification.value.notificationItems[0]?.NotificationRequestItem
    if (item === undefined) {
      return expect.fail("fixture has no item")
    }
    const signature = signAdyenNotificationItem(hmacKey, item)
    expect(signature._tag).toBe("Some")
    if (signature._tag === "Some") {
      expect(signature.value).toBe("coqCmt/IZ4E3CzPvMY8zTjQVL5hYJUiBRg8UU+iCWo0=")
    }
    expect(verifyAdyenNotification(hmacKey, notification.value)).toBe(true)
  }))

it("reads the live prefix from whatever address holds it", () => {
  const prefix = "1797a841fbb37ca7-AdyenDemo"
  for (const pasted of [prefix, ` ${prefix} `, `https://${prefix}-checkout-live.adyenpayments.com/checkout/v71/payments`, `${prefix}-pal-live.adyenpayments.com`]) {
    expect(adyenPrefixOf(pasted)).toBe(prefix)
  }
  for (const pasted of ["", "evil.example", "https://evil.example/", `${prefix}-checkout-live.adyenpayments.com.evil.example`]) {
    expect(adyenPrefixOf(pasted)).toBeUndefined()
  }
})

it.effect("keeps an account saved before live keys existed on the test host", () =>
  Effect.gen(function*() {
    expect(adyenDefinition.isSandbox({ apiKey, merchantAccount, hmacKey })).toBe(true)
    const connector = yield* adyenDefinition.make({ apiKey, merchantAccount, hmacKey })
    const mock = yield* makeMockHttpClient([{ method: "POST", url: `${base}/paymentMethods`, responses: [{ status: 200, body: "{}" }] }])
    if (connector.checkKeys._tag === "None") {
      return expect.fail("Adyen keys can be checked")
    }
    yield* connector.checkKeys.value.pipe(Effect.provide(mock.layer))
    expect((yield* mock.received)[0]?.url).toContain(base)
  }))
