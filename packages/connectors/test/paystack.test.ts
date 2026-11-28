import { createHmac } from "node:crypto"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"
import { DateTime, Duration, Effect, Layer, Schema } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { ConnectorAccountId, PaymentId, RefundId, TokenId, makeMoney } from "@zepay/domain"
import type { DeclineCode } from "@zepay/domain"
import type { ConnectorShape } from "../src/Connector.ts"
import { connectorReference } from "../src/protocol.ts"
import type { AuthorizeRequest, RefundRequest, WebhookRequest } from "../src/protocol.ts"
import { makePaystackConnector } from "../src/paystack/index.ts"
import type { PaystackConfig } from "../src/paystack/index.ts"
import { makeMockHttpClient } from "../src/testkit/http.ts"
import type { MockResponse, MockRoute, PendingRoute, RecordedRequest } from "../src/testkit/http.ts"
import { makeNodeFixtureLoader } from "../src/testkit/node.ts"

const config: PaystackConfig = { secretKey: "sk_test_zepay_not_a_real_key", defaultEmail: "buyer@example.com" }

const fixtures = makeNodeFixtureLoader(fileURLToPath(new URL("./fixtures/paystack/", import.meta.url)))

const paymentId = Schema.decodeSync(PaymentId)("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const refundId = Schema.decodeSync(RefundId)("ref_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const connectorAccountId = Schema.decodeSync(ConnectorAccountId)("ca_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const token = Schema.decodeSync(TokenId)("tok_01ARZ3NDEKTSV4RRFFQ69G5FAV")

const chargeReference = connectorReference("zp-pay-01ARZ3NDEKTSV4RRFFQ69G5FAV-attempt-1")
const refundReference = connectorReference("zp-ref-01ARZ3NDEKTSV4RRFFQ69G5FAV")

const ngn = (amount: bigint) => makeMoney(amount, "NGN")
const ghs = (amount: bigint) => makeMoney(amount, "GHS")

const authorizeRequest = (overrides: Partial<AuthorizeRequest> = {}): AuthorizeRequest => ({
  paymentId,
  connectorAccountId,
  amount: ngn(1000n),
  captureMode: "automatic",
  paymentMethod: { _tag: "card", token },
  idempotencyKey: "attempt-1",
  metadata: {},
  ...overrides
})

const refundRequest = (overrides: Partial<RefundRequest> = {}): RefundRequest => ({
  paymentId,
  refundId,
  reference: chargeReference,
  amount: ngn(700n),
  idempotencyKey: "refund-attempt-1",
  ...overrides
})

const requestAt = (received: ReadonlyArray<RecordedRequest>, index: number): RecordedRequest => {
  const request = received[index]
  if (request === undefined) {
    throw new Error(`expected a recorded request at index ${index}, saw ${received.length}`)
  }
  return request
}

const OutgoingChargeBody = Schema.Struct({
  email: Schema.optional(Schema.String),
  amount: Schema.optional(Schema.Number),
  currency: Schema.optional(Schema.String),
  reference: Schema.optional(Schema.String),
  authorization_code: Schema.optional(Schema.String),
  metadata: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  mobile_money: Schema.optional(Schema.Struct({ phone: Schema.String, provider: Schema.String })),
  transaction: Schema.optional(Schema.String),
  merchant_note: Schema.optional(Schema.String)
})

type OutgoingChargeBody = typeof OutgoingChargeBody.Type

const bodyOf = (request: RecordedRequest): OutgoingChargeBody =>
  Schema.decodeSync(Schema.fromJsonString(OutgoingChargeBody))(request.body)

const expectDrained = (pending: ReadonlyArray<PendingRoute>): void => {
  expect(pending.filter((route) => route.remaining > 0)).toEqual([])
}

const withMock = <A, E>(
  routes: ReadonlyArray<MockRoute>,
  use: (connector: ConnectorShape) => Effect.Effect<A, E, HttpClient.HttpClient>
): Effect.Effect<{ result: A; received: ReadonlyArray<RecordedRequest>; pending: ReadonlyArray<PendingRoute> }, E> =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient(routes)
    const connector = makePaystackConnector(config)
    const result = yield* use(connector).pipe(Effect.provide(mock.layer))
    const received = yield* mock.received
    const pending = yield* mock.pending
    return { result, received, pending }
  })

const chargeRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: /\/charge$/,
  responses
})

const verifyRoute = (reference: string, responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "GET",
  url: new RegExp(`/transaction/verify/${reference}$`),
  responses
})

const refundRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: /\/refund$/,
  responses
})

const fetchRefundRoute = (id: string, responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "GET",
  url: new RegExp(`/refund/${id}$`),
  responses
})

const refundListRoute = (reference: string, responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "GET",
  url: new RegExp(`/refund\\?reference=${reference}$`),
  responses
})

const declinedChargeBody = (gatewayResponse: string): string =>
  JSON.stringify({
    status: true,
    message: "Charge attempted",
    data: {
      reference: chargeReference,
      status: "failed",
      gateway_response: gatewayResponse
    }
  })

const codedDeclineBody = (gatewayResponseCode: string): string =>
  JSON.stringify({
    status: true,
    message: "Charge attempted",
    data: {
      reference: chargeReference,
      status: "failed",
      gateway_response_code: gatewayResponseCode
    }
  })

const signedWebhook = (secret: string, rawBody: string): WebhookRequest => ({
  rawBody,
  headers: { "x-paystack-signature": createHmac("sha512", secret).update(rawBody).digest("hex") }
})

/** Answers only after the delay, so the adapter's deadline has to win. */
const slowHttp = (delayMs: number): Layer.Layer<HttpClient.HttpClient> =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sleep(Duration.millis(delayMs)).pipe(
        Effect.as(HttpClientResponse.fromWeb(request, new Response("{}", { status: 200 })))
      )
    )
  )

/** Every exchange fails the way a refused socket does: a transport error with no HTTP status. */
const offlineHttp = (): Layer.Layer<HttpClient.HttpClient> =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.fail(new HttpClientError.HttpClientError({ reason: new HttpClientError.TransportError({ request }) }))
    )
  )

const humanDeclines: ReadonlyArray<readonly [string, DeclineCode]> = [
  ["Declined", "generic_decline"],
  ["Insufficient Funds", "insufficient_funds"],
  ["Not sufficient funds", "insufficient_funds"],
  ["Invalid card", "card_not_supported"],
  ["Invalid card number", "card_not_supported"],
  ["Expired card", "expired_card"],
  ["Invalid CVC", "incorrect_cvc"],
  ["Incorrect CVC", "incorrect_cvc"],
  ["Do Not Honour", "do_not_honor"],
  ["Restricted card", "do_not_honor"],
  ["Transaction limit exceeded", "limit_exceeded"],
  ["Timeout", "processing_error"],
  ["Currency not supported", "currency_not_supported"],
  ["Suspected fraud", "fraud_suspected"],
  ["Card reported stolen", "lost_or_stolen"],
  ["Lost card", "lost_or_stolen"],
  ["Something nobody documented", "generic_decline"]
]

const codedDeclines: ReadonlyArray<readonly [string, DeclineCode]> = [
  ["insufficient_funds", "insufficient_funds"],
  ["do_not_honor", "do_not_honor"],
  ["expired_card", "expired_card"],
  ["invalid_cvv", "incorrect_cvc"],
  ["card_not_supported", "card_not_supported"],
  ["currency_not_supported", "currency_not_supported"],
  ["limit_exceeded", "limit_exceeded"],
  ["lost_card", "lost_or_stolen"],
  ["stolen_card", "lost_or_stolen"],
  ["fraudulent", "fraud_suspected"],
  ["authentication_required", "authentication_required"],
  ["processing_error", "processing_error"],
  ["timeout", "processing_error"]
]

describe("paystack capabilities", () => {
  it("declares card and mobile money on five currencies with an HMAC-SHA512 webhook", () => {
    const connector = makePaystackConnector(config)
    expect(connector.capabilities.connector).toBe("paystack")
    expect(connector.capabilities.methods).toEqual(["card", "mobile_money"])
    expect(connector.capabilities.currencies).toEqual(["NGN", "GHS", "KES", "ZAR", "USD"])
    expect(connector.capabilities.countries).toEqual(["NG", "GH", "KE", "ZA"])
    expect(connector.capabilities.webhook).toBe("hmac_sha512")
    expect(connector.capabilities.captureModes).toEqual(["automatic"])
    expect(connector.capabilities.voidAuthorization).toBe(false)
    expect(connector.capabilities.partialCapture).toBe(false)
    expect(connector.capabilities.partialRefund).toBe(true)
    expect(connector.capabilities.sync).toBe(true)
  })
})

describe("paystack authorize", () => {
  it.effect("charges a card with the derived reference and the bearer secret", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("charge-success.json")
      const { result, received, pending } = yield* withMock([chargeRoute([{ body }])], (connector) =>
        connector.authorize(authorizeRequest())
      )

      expect(result._tag).toBe("authorized")
      if (result._tag === "authorized") {
        expect(result.reference).toBe(chargeReference)
        expect(result.amount).toEqual(ngn(1000n))
        expect(result.rawStatus).toBe("success")
        expect(result.captured).toBe(true)
        expect(result.pending).toBeUndefined()
      }

      const request = requestAt(received, 0)
      expect(request.method).toBe("POST")
      expect(request.url).toBe("https://api.paystack.co/charge")
      expect(request.headers["authorization"]).toBe(`Bearer ${config.secretKey}`)
      expect(bodyOf(request)).toMatchObject({
        email: "buyer@example.com",
        amount: 1000,
        currency: "NGN",
        reference: chargeReference,
        authorization_code: "tok_01ARZ3NDEKTSV4RRFFQ69G5FAV"
      })
      expectDrained(pending)
    })
  )

  it.effect.each(["pending", "ongoing", "processing", "queued"])(
    "reports a %s charge as pending instead of authorized",
    (status) =>
      Effect.gen(function*() {
        const body = JSON.stringify({
          status: true,
          message: "Charge attempted",
          data: { reference: chargeReference, status, amount: 1000, currency: "NGN" }
        })
        const { result } = yield* withMock([chargeRoute([{ body }])], (connector) => connector.authorize(authorizeRequest()))

        expect(result._tag).toBe("authorized")
        if (result._tag === "authorized") {
          expect(result.rawStatus).toBe(status)
          expect(result.pending).toBe(true)
          expect(result.captured).toBeUndefined()
          expect(result.amount).toEqual(ngn(1000n))
        }
      })
  )

  it.effect("sends the customer email and metadata the payment carries", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("charge-success.json")
      const { received } = yield* withMock([chargeRoute([{ body }])], (connector) =>
        connector.authorize(authorizeRequest({ metadata: { email: "payer@example.com", order: "A-17" } }))
      )

      expect(bodyOf(requestAt(received, 0))).toMatchObject({
        email: "payer@example.com",
        metadata: { email: "payer@example.com", order: "A-17" }
      })
    })
  )

  it.effect("refuses a charge when neither metadata nor config carries an email", () =>
    Effect.gen(function*() {
      const mock = yield* makeMockHttpClient([])
      const connector = makePaystackConnector({ secretKey: config.secretKey })
      const error = yield* Effect.flip(connector.authorize(authorizeRequest())).pipe(Effect.provide(mock.layer))
      expect(error._tag).toBe("ConnectorInvalidRequest")
      if (error._tag === "ConnectorInvalidRequest") {
        expect(error.field).toBe("metadata.email")
      }
    })
  )

  it.effect("asks the customer to confirm a mobile money charge on their phone", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("charge-pay-offline.json")
      const { result, received } = yield* withMock([chargeRoute([{ body }])], (connector) =>
        connector.authorize(
          authorizeRequest({ amount: ghs(100n), paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "0551234987" } })
        )
      )

      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.reference).toBe(chargeReference)
        expect(result.nextAction._tag).toBe("await_mobile_confirmation")
        if (result.nextAction._tag === "await_mobile_confirmation") {
          expect(result.nextAction.message).toBe("Please complete authorization process on your mobile phone")
        }
        expect(result.rawStatus).toBe("pay_offline")
      }

      expect(bodyOf(requestAt(received, 0))).toMatchObject({
        amount: 100,
        currency: "GHS",
        mobile_money: { phone: "0551234987", provider: "mtn" }
      })
    })
  )

  it.effect("shows an OTP action when Paystack asks for a code", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("charge-send-otp.json")
      const { result } = yield* withMock([chargeRoute([{ body }])], (connector) => connector.authorize(authorizeRequest()))

      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.nextAction).toEqual({ _tag: "display_otp", message: "Please enter the OTP sent to you" })
        expect(result.rawStatus).toBe("send_otp")
      }
    })
  )

  it.effect("redirects the customer to the bank page and keeps the return URL", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("charge-open-url.json")
      const { result } = yield* withMock([chargeRoute([{ body }])], (connector) =>
        connector.authorize(authorizeRequest({ returnUrl: "https://shop.example.com/return" }))
      )

      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.nextAction).toEqual({
          _tag: "redirect_to_url",
          url: "https://checkout.paystack.com/3ds/NDEyOTIyOmxpdmU",
          returnUrl: "https://shop.example.com/return"
        })
      }
    })
  )

  it.effect.each(humanDeclines)("maps the gateway response %s to %s", ([gatewayResponse, declineCode]) =>
    Effect.gen(function*() {
      const { result } = yield* withMock([chargeRoute([{ body: declinedChargeBody(gatewayResponse) }])], (connector) =>
        Effect.flip(connector.authorize(authorizeRequest()))
      )

      expect(result._tag).toBe("ConnectorDeclined")
      if (result._tag === "ConnectorDeclined") {
        expect(result.declineCode).toBe(declineCode)
        expect(result.rawCode).toBe(gatewayResponse)
      }
    })
  )

  it.effect.each(codedDeclines)("maps the gateway response code %s to %s", ([gatewayResponseCode, declineCode]) =>
    Effect.gen(function*() {
      const { result } = yield* withMock([chargeRoute([{ body: codedDeclineBody(gatewayResponseCode) }])], (connector) =>
        Effect.flip(connector.authorize(authorizeRequest()))
      )

      expect(result._tag).toBe("ConnectorDeclined")
      if (result._tag === "ConnectorDeclined") {
        expect(result.declineCode).toBe(declineCode)
        expect(result.rawCode).toBe(gatewayResponseCode)
      }
    })
  )

  it.effect("replays the original charge when Paystack answers a duplicate reference", () =>
    Effect.gen(function*() {
      const verify = yield* fixtures.text("verify-success.json")
      const { result, received } = yield* withMock(
        [
          chargeRoute([{ status: 400, body: JSON.stringify({ status: false, message: "Duplicate Transaction Reference" }) }]),
          verifyRoute(chargeReference, [{ body: verify }])
        ],
        (connector) => connector.authorize(authorizeRequest())
      )

      expect(result._tag).toBe("authorized")
      if (result._tag === "authorized") {
        expect(result.reference).toBe(chargeReference)
        expect(result.amount).toEqual(ngn(1000n))
        expect(result.rawStatus).toBe("success")
        expect(result.captured).toBe(true)
      }
      expect(received).toHaveLength(2)
      expect(requestAt(received, 1).method).toBe("GET")
      expect(requestAt(received, 1).url).toBe(
        "https://api.paystack.co/transaction/verify/zp-pay-01ARZ3NDEKTSV4RRFFQ69G5FAV-attempt-1"
      )
    })
  )

  it.effect("reports the original decline when the replayed charge had failed", () =>
    Effect.gen(function*() {
      const verify = yield* fixtures.text("verify-failed.json")
      const { result } = yield* withMock(
        [
          chargeRoute([{ status: 400, body: JSON.stringify({ status: false, message: "Duplicate Transaction Reference" }) }]),
          verifyRoute(chargeReference, [{ body: verify }])
        ],
        (connector) => Effect.flip(connector.authorize(authorizeRequest()))
      )

      expect(result._tag).toBe("ConnectorDeclined")
      if (result._tag === "ConnectorDeclined") {
        expect(result.declineCode).toBe("insufficient_funds")
      }
    })
  )

  it.effect("maps an HTTP 402 answer to a decline", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [chargeRoute([{ status: 402, body: JSON.stringify({ status: false, message: "Declined" }) }])],
        (connector) => Effect.flip(connector.authorize(authorizeRequest()))
      )

      expect(result._tag).toBe("ConnectorDeclined")
      if (result._tag === "ConnectorDeclined") {
        expect(result.declineCode).toBe("generic_decline")
        expect(result.rawCode).toBe("Declined")
        expect(result.rawMessage).toBe("Declined")
      }
    })
  )

  it.effect("maps a wrong secret to ConnectorAuthFailed", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [chargeRoute([{ status: 401, body: JSON.stringify({ status: false, message: "Invalid key" }) }])],
        (connector) => Effect.flip(connector.authorize(authorizeRequest()))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )

  it.effect("maps a rate limit to ConnectorRateLimited with the Retry-After delay", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [chargeRoute([{ status: 429, headers: { "retry-after": "3" }, body: JSON.stringify({ status: false }) }])],
        (connector) => Effect.flip(connector.authorize(authorizeRequest()))
      )
      expect(result._tag).toBe("ConnectorRateLimited")
      if (result._tag === "ConnectorRateLimited") {
        expect(result.retryAfterMs).toBe(3000)
      }
    })
  )

  it.effect("maps an HTTP 408 to ConnectorTimeout", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock([chargeRoute([{ status: 408, body: "" }])], (connector) =>
        Effect.flip(connector.authorize(authorizeRequest()))
      )
      expect(result._tag).toBe("ConnectorTimeout")
    })
  )

  it.effect.each([500, 502, 503, 504])("maps an HTTP %s to ConnectorUnavailable with its status", (status) =>
    Effect.gen(function*() {
      const { result } = yield* withMock([chargeRoute([{ status, body: "" }])], (connector) =>
        Effect.flip(connector.authorize(authorizeRequest()))
      )
      expect(result._tag).toBe("ConnectorUnavailable")
      if (result._tag === "ConnectorUnavailable") {
        expect(result.status).toBe(status)
      }
    })
  )

  it.effect("maps a rejected parameter to ConnectorInvalidRequest", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [chargeRoute([{ status: 400, body: JSON.stringify({ status: false, message: "Invalid amount" }) }])],
        (connector) => Effect.flip(connector.authorize(authorizeRequest()))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
    })
  )

  it.effect("maps a malformed body to ConnectorUnexpectedResponse with a snippet", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock([chargeRoute([{ status: 200, body: "<html>gateway</html>" }])], (connector) =>
        Effect.flip(connector.authorize(authorizeRequest()))
      )
      expect(result._tag).toBe("ConnectorUnexpectedResponse")
      if (result._tag === "ConnectorUnexpectedResponse") {
        expect(result.status).toBe(200)
        expect(result.bodySnippet).toBe("<html>gateway</html>")
      }
    })
  )

  it.effect("maps a charge status it does not know to ConnectorUnexpectedResponse", () =>
    Effect.gen(function*() {
      const body = JSON.stringify({
        status: true,
        message: "Charge attempted",
        data: { reference: chargeReference, status: "quantum", amount: 1000, currency: "NGN" }
      })
      const { result } = yield* withMock([chargeRoute([{ body }])], (connector) =>
        Effect.flip(connector.authorize(authorizeRequest()))
      )
      expect(result._tag).toBe("ConnectorUnexpectedResponse")
    })
  )

  it.effect("maps a currency that differs from the request to ConnectorUnexpectedResponse", () =>
    Effect.gen(function*() {
      const body = JSON.stringify({
        status: true,
        message: "Charge attempted",
        data: { reference: chargeReference, status: "success", amount: 1000, currency: "GHS" }
      })
      const { result } = yield* withMock([chargeRoute([{ body }])], (connector) =>
        Effect.flip(connector.authorize(authorizeRequest()))
      )
      expect(result._tag).toBe("ConnectorUnexpectedResponse")
    })
  )

  it.effect("maps an API-level rejection inside a 200 to a decline", () =>
    Effect.gen(function*() {
      const body = JSON.stringify({ status: false, message: "Insufficient Funds" })
      const { result } = yield* withMock([chargeRoute([{ body }])], (connector) =>
        Effect.flip(connector.authorize(authorizeRequest()))
      )
      expect(result._tag).toBe("ConnectorDeclined")
      if (result._tag === "ConnectorDeclined") {
        expect(result.declineCode).toBe("insufficient_funds")
        expect(result.rawCode).toBe("Insufficient Funds")
      }
    })
  )
})

describe("paystack transport", () => {
  it.live("gives up on a hung connection after the configured deadline", () =>
    Effect.gen(function*() {
      const connector = makePaystackConnector({ ...config, timeoutMs: 5 })
      const error = yield* connector.authorize(authorizeRequest()).pipe(Effect.provide(slowHttp(60)), Effect.flip)
      expect(error._tag).toBe("ConnectorTimeout")
    })
  )

  it.effect("reports a refused connection as unavailable instead of a timeout", () =>
    Effect.gen(function*() {
      const connector = makePaystackConnector(config)
      const error = yield* connector.authorize(authorizeRequest()).pipe(Effect.provide(offlineHttp()), Effect.flip)
      expect(error._tag).toBe("ConnectorUnavailable")
      if (error._tag === "ConnectorUnavailable") {
        expect(error.status).toBe(503)
      }
    })
  )
})

describe("paystack capture and void", () => {
  it.effect("refuses a capture and sends nothing, because Paystack captures when it approves", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(connector.capture({ paymentId, reference: chargeReference, amount: ngn(1000n), idempotencyKey: "cap-1" }))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("captureMode")
      }
      expect(received).toEqual([])
    })
  )

  it.effect("refuses a partial capture for the same reason", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(connector.capture({ paymentId, reference: chargeReference, amount: ngn(500n), idempotencyKey: "cap-2" }))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      expect(received).toEqual([])
    })
  )

  it.effect("refuses a void because no authorization is ever held", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(connector.void({ paymentId, reference: chargeReference, idempotencyKey: "void-1" }))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("captureMode")
      }
      expect(received).toEqual([])
    })
  )
})

describe("paystack refund", () => {
  it.effect("refunds part of a payment under its own refund reference", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("refund-pending.json")
      const { result, received } = yield* withMock([refundRoute([{ body }])], (connector) =>
        connector.refund(refundRequest({ reason: "damaged item" }))
      )

      expect(result._tag).toBe("refunded")
      if (result._tag === "refunded") {
        expect(result.reference).toBe(chargeReference)
        expect(result.refundReference).toBe(connectorReference("3018284"))
        expect(result.amount).toEqual(ngn(700n))
        expect(result.rawStatus).toBe("pending")
      }

      const request = requestAt(received, 0)
      expect(request.url).toBe("https://api.paystack.co/refund")
      expect(bodyOf(request)).toMatchObject({
        transaction: chargeReference,
        amount: 700,
        currency: "NGN",
        reference: refundReference,
        merchant_note: "damaged item"
      })
    })
  )

  it.effect("replays the accepted refund when Paystack answers 409 for a reused reference", () =>
    Effect.gen(function*() {
      const conflict = yield* fixtures.text("refund-conflict.json")
      const list = yield* fixtures.text("refund-list.json")
      const { result, received } = yield* withMock(
        [refundRoute([{ status: 409, body: conflict }]), refundListRoute(refundReference, [{ body: list }])],
        (connector) => connector.refund(refundRequest())
      )

      expect(result._tag).toBe("refunded")
      if (result._tag === "refunded") {
        expect(result.refundReference).toBe(connectorReference("3018284"))
        expect(result.rawStatus).toBe("pending")
      }

      expect(received).toHaveLength(2)
      expect(requestAt(received, 0).method).toBe("POST")
      expect(requestAt(received, 1).method).toBe("GET")
      expect(requestAt(received, 1).url).toBe(
        "https://api.paystack.co/refund?reference=zp-ref-01ARZ3NDEKTSV4RRFFQ69G5FAV"
      )
    })
  )

  it.effect("maps a refund the API rejects to ConnectorInvalidRequest", () =>
    Effect.gen(function*() {
      const body = JSON.stringify({ status: false, message: "Transaction not found" })
      const { result } = yield* withMock([refundRoute([{ body }])], (connector) =>
        Effect.flip(connector.refund(refundRequest()))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
    })
  )
})

describe("paystack sync", () => {
  it.effect("reports a successful transaction as captured with its amount", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("verify-success.json")
      const { result, received } = yield* withMock([verifyRoute(chargeReference, [{ body }])], (connector) =>
        connector.sync({ reference: chargeReference })
      )

      expect(result.reference).toBe(chargeReference)
      expect(result.status._tag).toBe("captured")
      if (result.status._tag === "captured") {
        expect(result.status.amount).toEqual(ngn(1000n))
        expect(result.status.rawStatus).toBe("success")
      }
      expect(requestAt(received, 0).url).toBe(
        "https://api.paystack.co/transaction/verify/zp-pay-01ARZ3NDEKTSV4RRFFQ69G5FAV-attempt-1"
      )
    })
  )

  it.effect("reports a failed transaction as a decline with the domain code", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("verify-failed.json")
      const { result } = yield* withMock([verifyRoute(chargeReference, [{ body }])], (connector) =>
        connector.sync({ reference: chargeReference })
      )

      expect(result.status._tag).toBe("declined")
      if (result.status._tag === "declined") {
        expect(result.status.declineCode).toBe("insufficient_funds")
        expect(result.status.rawCode).toBe("insufficient_funds")
      }
    })
  )

  it.effect("reports a pending transaction as pending", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("verify-pending.json")
      const { result } = yield* withMock([verifyRoute(chargeReference, [{ body }])], (connector) =>
        connector.sync({ reference: chargeReference })
      )
      expect(result.status._tag).toBe("pending")
    })
  )

  it.effect("maps an unknown transaction to ConnectorInvalidRequest", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [verifyRoute("zp-missing", [{ status: 404, body: JSON.stringify({ status: false, message: "Transaction not found" }) }])],
        (connector) => Effect.flip(connector.sync({ reference: connectorReference("zp-missing") }))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
    })
  )

  it.effect("maps a status Paystack adds later to ConnectorUnexpectedResponse", () =>
    Effect.gen(function*() {
      const body = JSON.stringify({
        status: true,
        message: "Verification successful",
        data: { reference: chargeReference, status: "quantum", amount: 1000, currency: "NGN" }
      })
      const { result } = yield* withMock([verifyRoute(chargeReference, [{ body }])], (connector) =>
        Effect.flip(connector.sync({ reference: chargeReference }))
      )
      expect(result._tag).toBe("ConnectorUnexpectedResponse")
    })
  )
})

describe("paystack syncRefund", () => {
  it.effect("reports a processed refund as succeeded with the refunded amount", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("refund-processed.json")
      const { result, received } = yield* withMock([fetchRefundRoute("3018285", [{ body }])], (connector) =>
        connector.syncRefund({ refundId, reference: chargeReference, refundReference: "3018285" })
      )

      expect(result._tag).toBe("succeeded")
      if (result._tag === "succeeded") {
        expect(result.amount).toEqual(ngn(700n))
        expect(result.rawStatus).toBe("processed")
      }
      expect(requestAt(received, 0).url).toBe("https://api.paystack.co/refund/3018285")
    })
  )

  it.effect("reports a refund still with the processor as pending", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("refund-pending.json")
      const { result } = yield* withMock([fetchRefundRoute("3018284", [{ body }])], (connector) =>
        connector.syncRefund({ refundId, reference: chargeReference, refundReference: "3018284" })
      )
      expect(result._tag).toBe("pending")
      if (result._tag === "pending") {
        expect(result.rawStatus).toBe("pending")
      }
    })
  )

  it.effect("reports a failed refund as failed with the error that explains it", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("refund-failed.json")
      const { result } = yield* withMock([fetchRefundRoute("3018286", [{ body }])], (connector) =>
        connector.syncRefund({ refundId, reference: chargeReference, refundReference: "3018286" })
      )
      expect(result._tag).toBe("failed")
      if (result._tag === "failed") {
        expect(result.rawStatus).toBe("failed")
        expect(result.error._tag).toBe("ConnectorDeclined")
      }
    })
  )

  it.effect("maps an unknown refund to ConnectorInvalidRequest", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [fetchRefundRoute("999999", [{ status: 404, body: JSON.stringify({ status: false, message: "Refund not found" }) }])],
        (connector) =>
          Effect.flip(connector.syncRefund({ refundId, reference: chargeReference, refundReference: "999999" }))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
    })
  )
})

describe("paystack webhooks", () => {
  it.effect("accepts a signed charge.success and parses the payment event", () =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook-charge-success.json")
      const { result } = yield* withMock([], (connector) =>
        connector.parseWebhook(signedWebhook(config.secretKey, rawBody))
      )

      expect(result._tag).toBe("payment")
      if (result._tag === "payment") {
        expect(result.eventId).toBe("charge.success:302961")
        expect(result.rawType).toBe("charge.success")
        expect(result.reference).toBe(chargeReference)
        expect(result.status._tag).toBe("captured")
        if (result.status._tag === "captured") {
          expect(result.status.amount).toEqual(ngn(1000n))
        }
      }
    })
  )

  it.effect("accepts a signed refund.processed and parses the refund event", () =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook-refund-processed.json")
      const { result } = yield* withMock([], (connector) =>
        connector.parseWebhook(signedWebhook(config.secretKey, rawBody))
      )

      expect(result._tag).toBe("refund")
      if (result._tag === "refund") {
        expect(result.eventId).toBe("refund.processed:zp-ref-01ARZ3NDEKTSV4RRFFQ69G5FAV")
        expect(result.reference).toBe(refundReference)
        expect(result.paymentReference).toBe(chargeReference)
        expect(result.status).toBe("succeeded")
        expect(result.amount).toEqual(ngn(700n))
        expect(DateTime.toEpochMillis(result.occurredAt)).toBe(Date.parse("2026-11-29T10:05:00.000Z"))
      }
    })
  )

  it.effect("verifies a genuine signature", () =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook-charge-success.json")
      const { result } = yield* withMock([], (connector) =>
        connector.verifyWebhook(signedWebhook(config.secretKey, rawBody))
      )
      expect(result).toBeUndefined()
    })
  )

  it.effect("rejects a tampered body", () =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook-charge-success.json")
      const request = signedWebhook(config.secretKey, rawBody)
      const tampered: WebhookRequest = { rawBody: rawBody.replaceAll("1000", "1000000"), headers: request.headers }
      const { result } = yield* withMock([], (connector) => Effect.flip(connector.verifyWebhook(tampered)))
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )

  it.effect("rejects a body signed with another secret", () =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook-charge-success.json")
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(connector.verifyWebhook(signedWebhook("sk_test_the_wrong_key", rawBody)))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )

  it.effect("rejects a request with no signature header", () =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook-charge-success.json")
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(connector.verifyWebhook({ rawBody, headers: {} }))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )

  it.effect("refuses to parse an unsigned body", () =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook-charge-success.json")
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(connector.parseWebhook({ rawBody, headers: {} }))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )
})
