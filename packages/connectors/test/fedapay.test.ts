import { createHmac } from "node:crypto"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import type { HttpClient } from "effect/http"
import {
  ConnectorAccountId,
  PaymentId,
  RefundId,
  TokenId,
  makeMoney
} from "@zepay/domain"
import type { Money } from "@zepay/domain"
import type { ConnectorShape } from "../src/Connector.ts"
import { connectorReference, countryCode } from "../src/protocol.ts"
import type { AuthorizeRequest, RefundRequest, WebhookRequest } from "../src/protocol.ts"
import { makeFedapayConnector } from "../src/fedapay/index.ts"
import type { FedapayConfig } from "../src/fedapay/index.ts"
import { makeMockHttpClient } from "../src/testkit/http.ts"
import type { MockResponse, MockRoute, PendingRoute, RecordedRequest } from "../src/testkit/http.ts"
import { makeNodeFixtureLoader } from "../src/testkit/node.ts"

const config: FedapayConfig = {
  secretKey: "sk_test_fedapay_not_real",
  webhookSecret: "whsec_fedapay_not_real"
}

const fixtures = makeNodeFixtureLoader(fileURLToPath(new URL("./fixtures/fedapay/", import.meta.url)))

const paymentId = Schema.decodeSync(PaymentId)("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const refundId = Schema.decodeSync(RefundId)("ref_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const connectorAccountId = Schema.decodeSync(ConnectorAccountId)("ca_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const token = Schema.decodeSync(TokenId)("tok_01ARZ3NDEKTSV4RRFFQ69G5FAV")

const baseUrl = "https://api.fedapay.com/v1"
const transactionUrl = `${baseUrl}/transactions`
const tokenPath = /\/transactions\/[0-9]+\/token$/
const transactionPath = /\/transactions\/[0-9]+$/
const merchantPath = /\/transactions\/merchant\/[^/]+$/
const mtnOpenPath = /\/transactions\/mtn_open$/

const xof = (amount: bigint): Money => makeMoney(amount, "XOF")
const ngn = (amount: bigint): Money => makeMoney(amount, "NGN")

const mobile = (overrides: Partial<AuthorizeRequest> = {}): AuthorizeRequest => ({
  paymentId,
  connectorAccountId,
  amount: xof(1500n),
  captureMode: "automatic",
  paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "+229 97 00 00 00" },
  idempotencyKey: "attempt-1",
  metadata: {},
  description: "Order 1042",
  country: countryCode("BJ"),
  returnUrl: "https://shop.example/return",
  ...overrides
})

const card = (overrides: Partial<AuthorizeRequest> = {}): AuthorizeRequest =>
  mobile({ paymentMethod: { _tag: "card", token }, ...overrides })

const refundRequest = (): RefundRequest => ({
  paymentId,
  refundId,
  reference: connectorReference("9001"),
  amount: xof(500n),
  idempotencyKey: "refund-attempt-1"
})

const OutgoingTransaction = Schema.Struct({
  description: Schema.String,
  amount: Schema.Number,
  currency: Schema.Struct({ iso: Schema.String }),
  merchant_reference: Schema.String,
  callback_url: Schema.optional(Schema.String),
  customer: Schema.optional(
    Schema.Struct({
      phone_number: Schema.Struct({ number: Schema.String, country: Schema.String })
    })
  )
})

type OutgoingTransaction = typeof OutgoingTransaction.Type

const bodyOf = (request: RecordedRequest): OutgoingTransaction =>
  Schema.decodeSync(Schema.fromJsonString(OutgoingTransaction))(request.body)

const requestAt = (received: ReadonlyArray<RecordedRequest>, index: number): RecordedRequest => {
  const request = received[index]
  if (request === undefined) {
    throw new Error(`expected a recorded request at index ${index}, saw ${received.length}`)
  }
  return request
}

const expectDrained = (pending: ReadonlyArray<PendingRoute>): void => {
  expect(pending.filter((route) => route.remaining > 0)).toEqual([])
}

const withMock = <A, E>(
  routes: ReadonlyArray<MockRoute>,
  use: (connector: ConnectorShape) => Effect.Effect<A, E, HttpClient.HttpClient>
): Effect.Effect<{ result: A; received: ReadonlyArray<RecordedRequest>; pending: ReadonlyArray<PendingRoute> }, E> =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient(routes)
    const connector = makeFedapayConnector(config)
    const result = yield* use(connector).pipe(Effect.provide(mock.layer))
    const received = yield* mock.received
    const pending = yield* mock.pending
    return { result, received, pending }
  })

const createRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: transactionUrl,
  responses
})

const tokenRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: tokenPath,
  responses
})

const readRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "GET",
  url: transactionPath,
  responses
})

const merchantRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "GET",
  url: merchantPath,
  responses
})

const modeRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: mtnOpenPath,
  responses
})

describe("FedaPay capabilities", () => {
  it("declares cards, mobile money and wallet redirect on XOF with an HMAC webhook", () => {
    const connector = makeFedapayConnector(config)
    expect(connector.capabilities.connector).toBe("fedapay")
    expect(connector.capabilities.methods).toEqual(["card", "mobile_money", "wallet_redirect"])
    expect(connector.capabilities.currencies).toEqual(["XOF"])
    expect(connector.capabilities.countries).toEqual(["BJ", "TG", "CI", "SN", "NE", "GN", "ML", "BF"])
    expect(connector.capabilities.webhook).toBe("hmac_sha256")
    expect(connector.capabilities.captureModes).toEqual(["automatic"])
    expect(connector.capabilities.partialRefund).toBe(false)
    expect(connector.capabilities.voidAuthorization).toBe(false)
    expect(connector.capabilities.sync).toBe(true)
  })
})

describe("FedaPay authorize", () => {
  it.effect("creates a transaction, a token and a direct mobile money charge", () =>
    Effect.gen(function*() {
      const created = yield* fixtures.text("transaction-created.json")
      const tokenBody = yield* fixtures.text("token.json")
      const { result, received, pending } = yield* withMock(
        [createRoute([{ body: created }]), tokenRoute([{ body: tokenBody }]), modeRoute([{ body: "{}" }])],
        (connector) => connector.authorize(mobile())
      )

      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.reference).toBe(connectorReference("9001"))
        expect(result.amount).toEqual(xof(1500n))
        expect(result.nextAction._tag).toBe("await_mobile_confirmation")
        expect(result.rawStatus).toBe("pending")
      }

      const create = requestAt(received, 0)
      expect(create.method).toBe("POST")
      expect(create.url).toBe(transactionUrl)
      expect(create.headers["authorization"]).toBe(`Bearer ${config.secretKey}`)
      expect(bodyOf(create)).toMatchObject({
        description: "Order 1042",
        amount: 1500,
        currency: { iso: "XOF" },
        merchant_reference: "attempt-1",
        callback_url: "https://shop.example/return",
        customer: { phone_number: { number: "22997000000", country: "BJ" } }
      })

      expect(requestAt(received, 1).url).toBe(`${transactionUrl}/9001/token`)
      const mode = requestAt(received, 2)
      expect(mode.url).toBe(`${transactionUrl}/mtn_open`)
      expect(Schema.decodeSync(Schema.fromJsonString(Schema.Unknown))(mode.body)).toMatchObject({
        token: "tok_fedapay_1",
        phone_number: { number: "22997000000", country: "BJ" }
      })
      expectDrained(pending)
    })
  )

  it.effect("sends a card to FedaPay's page without sending the vault token", () =>
    Effect.gen(function*() {
      const created = yield* fixtures.text("transaction-created.json")
      const tokenBody = yield* fixtures.text("token.json")
      const { result, received } = yield* withMock(
        [createRoute([{ body: created }]), tokenRoute([{ body: tokenBody }])],
        (connector) => connector.authorize(card())
      )

      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.nextAction).toEqual({
          _tag: "redirect_to_url",
          url: "https://checkout.fedapay.com/pay/9001",
          returnUrl: "https://shop.example/return"
        })
      }
      expect(requestAt(received, 0).body).not.toContain("tok_01ARZ3NDEKTSV4RRFFQ69G5FAV")
      expect(received).toHaveLength(2)
    })
  )

  it.effect("sends a wallet redirect to the hosted page", () =>
    Effect.gen(function*() {
      const created = yield* fixtures.text("transaction-created.json")
      const tokenBody = yield* fixtures.text("token.json")
      const { result } = yield* withMock(
        [createRoute([{ body: created }]), tokenRoute([{ body: tokenBody }])],
        (connector) => connector.authorize(mobile({ paymentMethod: { _tag: "wallet_redirect", provider: "wave" } }))
      )
      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.nextAction._tag).toBe("redirect_to_url")
      }
    })
  )

  it.effect("sends a mobile money network with no direct mode to the hosted page", () =>
    Effect.gen(function*() {
      const created = yield* fixtures.text("transaction-created.json")
      const tokenBody = yield* fixtures.text("token.json")
      const { result, received } = yield* withMock(
        [createRoute([{ body: created }]), tokenRoute([{ body: tokenBody }])],
        (connector) =>
          connector.authorize(
            mobile({ paymentMethod: { _tag: "mobile_money", provider: "orange", phoneNumber: "+22997000000" } })
          )
      )
      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.nextAction._tag).toBe("redirect_to_url")
      }
      expect(received).toHaveLength(2)
    })
  )

  it.effect("decodes a transaction wrapped in v1/transaction", () =>
    Effect.gen(function*() {
      const created = yield* fixtures.text("transaction-wrapped.json")
      const tokenBody = yield* fixtures.text("token.json")
      const { result } = yield* withMock(
        [createRoute([{ body: created }]), tokenRoute([{ body: tokenBody }])],
        (connector) => connector.authorize(card())
      )
      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.reference).toBe(connectorReference("9002"))
      }
    })
  )

  it.effect("finds the original transaction when a retried reference is refused", () =>
    Effect.gen(function*() {
      const duplicate = JSON.stringify({ message: "merchant_reference already exists" })
      const created = yield* fixtures.text("transaction-created.json")
      const tokenBody = yield* fixtures.text("token.json")
      const { result, received } = yield* withMock(
        [
          createRoute([{ status: 409, body: duplicate }]),
          merchantRoute([{ body: created }]),
          tokenRoute([{ body: tokenBody }]),
          modeRoute([{ body: "{}" }])
        ],
        (connector) => connector.authorize(mobile())
      )

      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.reference).toBe(connectorReference("9001"))
      }
      expect(received.map((request) => request.method)).toEqual(["POST", "GET", "POST", "POST"])
      expect(requestAt(received, 1).url).toBe(`${transactionUrl}/merchant/attempt-1`)
    })
  )

  it.effect("refuses an amount that does not divide into whole units", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(connector.authorize(mobile({ amount: ngn(1001n) })))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("amount")
      }
      expect(received).toEqual([])
    })
  )
})

describe("FedaPay sync", () => {
  it.effect.each([
    ["transaction-approved.json", "captured", undefined],
    ["transaction-transferred.json", "captured", undefined],
    ["transaction-pending.json", "pending", undefined],
    ["transaction-declined.json", "declined", "generic_decline"],
    ["transaction-declined-insufficient.json", "declined", "insufficient_funds"],
    ["transaction-canceled.json", "declined", "generic_decline"],
    ["transaction-expired.json", "declined", "generic_decline"],
    ["transaction-refunded.json", "captured", undefined]
  ] as const)("maps %s to %s", (row) =>
    Effect.gen(function*() {
      const [fixture, tag, declineCode] = row
      const body = yield* fixtures.text(fixture)
      const { result } = yield* withMock([readRoute([{ body }])], (connector) =>
        connector.sync({ reference: connectorReference("9001") })
      )
      expect(result.status._tag).toBe(tag)
      if (fixture === "transaction-approved.json") {
        expect(result.fee).toEqual(xof(25n))
      }
      if (result.status._tag === "captured") {
        expect(result.status.amount).toEqual(xof(1500n))
      }
      if (result.status._tag === "declined" && declineCode !== undefined) {
        expect(result.status.declineCode).toBe(declineCode)
      }
    })
  )

  it.effect("maps an unknown transaction to ConnectorInvalidRequest", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [readRoute([{ status: 404, body: JSON.stringify({ message: "Not found" }) }])],
        (connector) => Effect.flip(connector.sync({ reference: connectorReference("9999") }))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
    })
  )

  it.effect("maps a status it does not know to ConnectorUnexpectedResponse", () =>
    Effect.gen(function*() {
      const body = JSON.stringify({ id: 9001, status: "quantum", amount: 1500, currency: { iso: "XOF" } })
      const { result } = yield* withMock([readRoute([{ body }])], (connector) =>
        Effect.flip(connector.sync({ reference: connectorReference("9001") }))
      )
      expect(result._tag).toBe("ConnectorUnexpectedResponse")
    })
  )
})

describe("FedaPay refusals", () => {
  it.effect("refuses a refund because FedaPay has no public refund API", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(connector.refund(refundRequest()))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("refund")
      }
      expect(received).toEqual([])
    })
  )

  it.effect("refuses a capture because capture is automatic", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(
          connector.capture({
            paymentId,
            reference: connectorReference("9001"),
            amount: xof(1500n),
            idempotencyKey: "cap-1"
          })
        )
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      expect(received).toEqual([])
    })
  )

  it.effect("refuses a void because no authorization is held", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(connector.void({ paymentId, reference: connectorReference("9001"), idempotencyKey: "void-1" }))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      expect(received).toEqual([])
    })
  )
})

const signedWebhook = (
  rawBody: string,
  timestampSeconds: number,
  overrides: Partial<WebhookRequest> = {}
): WebhookRequest => ({
  rawBody,
  headers: {
    "x-fedapay-signature": `t=${timestampSeconds},s=${createHmac("sha256", config.webhookSecret)
      .update(`${timestampSeconds}.${rawBody}`)
      .digest("hex")}`
  },
  ...overrides
})

describe("FedaPay webhooks", () => {
  it.effect("accepts a genuine signature", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const rawBody = yield* fixtures.text("webhook-approved.json")
      const { result } = yield* withMock([], (connector) =>
        connector.verifyWebhook(signedWebhook(rawBody, Math.floor(now / 1000)))
      )
      expect(result).toBeUndefined()
    })
  )

  it.effect("accepts any one of several s values", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const rawBody = yield* fixtures.text("webhook-approved.json")
      const seconds = Math.floor(now / 1000)
      const valid = createHmac("sha256", config.webhookSecret).update(`${seconds}.${rawBody}`).digest("hex")
      const { result } = yield* withMock([], (connector) =>
        connector.verifyWebhook({
          rawBody,
          headers: { "x-fedapay-signature": `t=${seconds},s=deadbeef,s=${valid}` }
        })
      )
      expect(result).toBeUndefined()
    })
  )

  it.effect("rejects a tampered body", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const rawBody = yield* fixtures.text("webhook-approved.json")
      const request = signedWebhook(rawBody, Math.floor(now / 1000))
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(connector.verifyWebhook({ ...request, rawBody: `${rawBody} ` }))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )

  it.effect("rejects a signature made with another secret", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const rawBody = yield* fixtures.text("webhook-approved.json")
      const seconds = Math.floor(now / 1000)
      const wrong = createHmac("sha256", "whsec_other").update(`${seconds}.${rawBody}`).digest("hex")
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(
          connector.verifyWebhook({
            rawBody,
            headers: { "x-fedapay-signature": `t=${seconds},s=${wrong}` }
          })
        )
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )

  it.effect("rejects a signature older than five minutes", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const rawBody = yield* fixtures.text("webhook-approved.json")
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(connector.verifyWebhook(signedWebhook(rawBody, Math.floor(now / 1000) - 400)))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )

  it.effect("rejects a request with no signature header", () =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook-approved.json")
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(connector.verifyWebhook({ rawBody, headers: {} }))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )

  it.effect("parses the event and confirms the status with the API", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const rawBody = yield* fixtures.text("webhook-approved.json")
      const pending = yield* fixtures.text("transaction-pending.json")
      const { result } = yield* withMock([readRoute([{ body: pending }])], (connector) =>
        connector.parseWebhook(signedWebhook(rawBody, Math.floor(now / 1000)))
      )
      expect(result._tag).toBe("payment")
      if (result._tag === "payment") {
        expect(result.eventId).toBe("7001")
        expect(result.rawType).toBe("transaction.approved")
        expect(result.reference).toBe(connectorReference("9001"))
        expect(result.status._tag).toBe("pending")
      }
    })
  )

  it.effect("refuses to parse an unsigned body", () =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook-approved.json")
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(connector.parseWebhook({ rawBody, headers: {} }))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )
})
