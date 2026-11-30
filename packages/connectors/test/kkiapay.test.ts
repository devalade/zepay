import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import type { HttpClient } from "effect/http"
import {
  ConnectorAccountId,
  PaymentId,
  RefundId,
  isRetryable,
  makeMoney
} from "@zepay/domain"
import type { Money } from "@zepay/domain"
import type { ConnectorShape } from "../src/Connector.ts"
import { connectorReference, countryCode } from "../src/protocol.ts"
import type { AuthorizeRequest, RefundRequest, WebhookRequest } from "../src/protocol.ts"
import {
  kkiapayFailureRows,
  makeKkiapayConnector
} from "../src/kkiapay/index.ts"
import type { KkiapayConfig } from "../src/kkiapay/index.ts"
import { makeMockHttpClient } from "../src/testkit/http.ts"
import type { MockResponse, MockRoute, PendingRoute, RecordedRequest } from "../src/testkit/http.ts"

const config: KkiapayConfig = {
  publicKey: "kkiapay_public_not_real",
  privateKey: "kkiapay_private_not_real",
  secretKey: "kkiapay_secret_not_real",
  webhookSecret: "kkiapay_webhook_not_real"
}

const paymentId = Schema.decodeSync(PaymentId)("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const refundId = Schema.decodeSync(RefundId)("ref_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const connectorAccountId = Schema.decodeSync(ConnectorAccountId)("ca_01ARZ3NDEKTSV4RRFFQ69G5FAV")

const baseUrl = "https://api.kkiapay.me"
const channelUrl = `${baseUrl}/api/v1/utils/claimchannel`
const requestUrl = `${baseUrl}/api/v1/payments/request`
const statusUrl = `${baseUrl}/api/v1/transactions/status`
const revertUrl = `${baseUrl}/api/v1/transactions/revert`

const channel = "channel_9f2"
const transactionId = "0845058258857440"

const xof = (amount: bigint): Money => makeMoney(amount, "XOF")

const mobile = (overrides: Partial<AuthorizeRequest> = {}): AuthorizeRequest => ({
  paymentId,
  connectorAccountId,
  amount: xof(1500n),
  captureMode: "automatic",
  paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "+229 97 00 00 00" },
  idempotencyKey: "attempt-1",
  metadata: {},
  country: countryCode("BJ"),
  ...overrides
})

const refundRequest = (overrides: Partial<RefundRequest> = {}): RefundRequest => ({
  paymentId,
  refundId,
  reference: connectorReference(transactionId),
  amount: xof(1500n),
  idempotencyKey: "refund-attempt-1",
  ...overrides
})

const OutgoingPayment = Schema.Struct({
  phoneNumber: Schema.String,
  amount: Schema.Number,
  contact: Schema.String,
  partnerId: Schema.String,
  callback: Schema.String,
  firstname: Schema.optional(Schema.String),
  lastname: Schema.optional(Schema.String),
  email: Schema.optional(Schema.String)
})

type OutgoingPayment = typeof OutgoingPayment.Type

const transactionBody = Schema.Struct({ transactionId: Schema.String })

const bodyOf = <A, I>(request: RecordedRequest, schema: Schema.Codec<A, I, never, never>): A =>
  Schema.decodeSync(Schema.fromJsonString(schema))(request.body)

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
    const connector = makeKkiapayConnector(config)
    const result = yield* use(connector).pipe(Effect.provide(mock.layer))
    const received = yield* mock.received
    const pending = yield* mock.pending
    return { result, received, pending }
  })

const channelRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "GET",
  url: channelUrl,
  responses
})

const requestRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: requestUrl,
  responses
})

const statusRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: statusUrl,
  responses
})

const revertRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: revertUrl,
  responses
})

const claimed = (): MockRoute => channelRoute([{ body: JSON.stringify(channel) }])

const accepted = (): MockRoute => requestRoute([{ body: JSON.stringify({ status: "SUCCESS" }) }])

const webhook = (body: unknown, overrides: Partial<WebhookRequest> = {}): WebhookRequest => ({
  rawBody: JSON.stringify(body),
  headers: { "x-kkiapay-secret": config.webhookSecret },
  ...overrides
})

const callbackBody = (overrides: {
  readonly partnerId?: string
  readonly amount?: number
  readonly event?: string
  readonly isPaymentSucces?: boolean
  readonly failureCode?: string
} = {}) => ({
  transactionId,
  partnerId: "attempt-1",
  amount: 1500,
  event: "transaction.success",
  isPaymentSucces: true,
  ...overrides
})

describe("KkiaPay capabilities", () => {
  it("declares mobile money on XOF with a shared-secret webhook", () => {
    const connector = makeKkiapayConnector(config)
    expect(connector.capabilities.connector).toBe("kkiapay")
    expect(connector.capabilities.methods).toEqual(["mobile_money"])
    expect(connector.capabilities.currencies).toEqual(["XOF"])
    expect(connector.capabilities.countries).toEqual(["BJ", "CI", "TG", "SN", "NE"])
    expect(connector.capabilities.webhook).toBe("shared_secret")
    expect(connector.capabilities.captureModes).toEqual(["automatic"])
    expect(connector.capabilities.partialCapture).toBe(false)
    expect(connector.capabilities.partialRefund).toBe(false)
    expect(connector.capabilities.voidAuthorization).toBe(false)
    expect(connector.capabilities.sync).toBe(true)
  })
})

describe("KkiaPay authorize", () => {
  it.effect("claims a channel and posts the request with the attempt id as partnerId", () =>
    Effect.gen(function*() {
      const { result, received, pending } = yield* withMock([claimed(), accepted()], (connector) =>
        connector.authorize(
          mobile({
            metadata: { first_name: "Ada", last_name: "Okafor", email: "ada@example.com" }
          })
        )
      )

      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.reference).toBe(connectorReference("attempt-1"))
        expect(result.nextAction._tag).toBe("await_mobile_confirmation")
        expect(result.rawStatus).toBe("SUCCESS")
        expect(result.amount).toEqual(xof(1500n))
      }

      const claim = requestAt(received, 0)
      expect(claim.method).toBe("GET")
      expect(claim.url).toBe(channelUrl)
      expect(claim.headers["x-api-key"]).toBe(config.publicKey)

      const sent = requestAt(received, 1)
      expect(sent.method).toBe("POST")
      expect(sent.url).toBe(requestUrl)
      expect(sent.headers["x-api-key"]).toBe(config.publicKey)
      expect(bodyOf(sent, OutgoingPayment)).toEqual({
        phoneNumber: "22997000000",
        amount: 1500,
        contact: channel,
        partnerId: "attempt-1",
        callback: `https://zepay.zecreator.com/webhooks/kkiapay/${connectorAccountId}`,
        firstname: "Ada",
        lastname: "Okafor",
        email: "ada@example.com"
      })
      expectDrained(pending)
    })
  )

  it.effect("sends no names when the request carries none", () =>
    Effect.gen(function*() {
      const { received } = yield* withMock([claimed(), accepted()], (connector) => connector.authorize(mobile()))
      expect(bodyOf(requestAt(received, 1), OutgoingPayment)).toEqual({
        phoneNumber: "22997000000",
        amount: 1500,
        contact: channel,
        partnerId: "attempt-1",
        callback: `https://zepay.zecreator.com/webhooks/kkiapay/${connectorAccountId}`
      })
    })
  )

  it.effect("keeps the transaction id as the reference when the answer carries one", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [claimed(), requestRoute([{ body: JSON.stringify({ status: "SUCCESS", transactionId }) }])],
        (connector) => connector.authorize(mobile())
      )
      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.reference).toBe(connectorReference(transactionId))
      }
    })
  )

  it.effect("reads a plain-text channel", () =>
    Effect.gen(function*() {
      const { received } = yield* withMock([channelRoute([{ body: channel }]), accepted()], (connector) =>
        connector.authorize(mobile())
      )
      expect(bodyOf(requestAt(received, 1), OutgoingPayment).contact).toBe(channel)
    })
  )

  it.effect("refuses a currency that is not XOF", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(connector.authorize(mobile({ amount: makeMoney(1500n, "NGN") })))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("amount")
      }
      expect(received).toEqual([])
    })
  )

  it.effect("refuses a network KkiaPay does not take", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(
          connector.authorize(
            mobile({ paymentMethod: { _tag: "mobile_money", provider: "wave", phoneNumber: "+22997000000" } })
          )
        )
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("paymentMethod.provider")
      }
      expect(received).toEqual([])
    })
  )

  it.effect("refuses a country KkiaPay does not take", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(connector.authorize(mobile({ country: countryCode("GH") })))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("paymentMethod.provider")
      }
      expect(received).toEqual([])
    })
  )

  it.effect("refuses a payment method that is not mobile money", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(connector.authorize(mobile({ paymentMethod: { _tag: "bank_transfer" } })))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("paymentMethod")
      }
      expect(received).toEqual([])
    })
  )
})

describe("KkiaPay decline table", () => {
  it.effect.each(kkiapayFailureRows)("maps $rawCode as the table says", (row) =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [claimed(), requestRoute([{ status: 400, body: JSON.stringify({ status: row.rawCode, reason: row.rawCode }) }])],
        (connector) => Effect.result(connector.authorize(mobile()))
      )
      expect(result._tag).toBe("Failure")
      if (result._tag === "Failure") {
        switch (row.failure._tag) {
          case "declined":
            expect(result.failure._tag).toBe("ConnectorDeclined")
            if (result.failure._tag === "ConnectorDeclined") {
              expect(result.failure.declineCode).toBe(row.failure.declineCode)
            }
            return
          case "invalid":
            expect(result.failure._tag).toBe("ConnectorInvalidRequest")
            if (result.failure._tag === "ConnectorInvalidRequest") {
              expect(result.failure.field).toBe(row.failure.field)
            }
        }
      }
    })
  )

  it.effect("folds an unknown code to generic_decline", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [claimed(), requestRoute([{ status: 400, body: JSON.stringify({ status: "SOMETHING_NEW" }) }])],
        (connector) => Effect.flip(connector.authorize(mobile()))
      )
      expect(result._tag).toBe("ConnectorDeclined")
      if (result._tag === "ConnectorDeclined") {
        expect(result.declineCode).toBe("generic_decline")
      }
    })
  )

  it.effect("makes processing_error retryable so failover can move the payment", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [claimed(), requestRoute([{ status: 400, body: JSON.stringify({ status: "processing_error" }) }])],
        (connector) => Effect.flip(connector.authorize(mobile()))
      )
      expect(result._tag).toBe("ConnectorDeclined")
      if (result._tag === "ConnectorDeclined") {
        expect(result.declineCode).toBe("processing_error")
      }
      expect(isRetryable(result)).toBe(true)
    })
  )

  it("keeps every failure code once", () => {
    const codes = kkiapayFailureRows.map((row) => row.rawCode)
    expect(new Set(codes).size).toBe(codes.length)
    expect(kkiapayFailureRows).toHaveLength(6)
  })
})

describe("KkiaPay HTTP failures", () => {
  it.effect.each([
    [401, "ConnectorAuthFailed"],
    [429, "ConnectorRateLimited"],
    [408, "ConnectorTimeout"],
    [503, "ConnectorUnavailable"],
    [502, "ConnectorUnavailable"]
  ] as const)("maps HTTP %s to %s", (row) =>
    Effect.gen(function*() {
      const [status, tag] = row
      const { result } = yield* withMock([claimed(), requestRoute([{ status, body: "" }])], (connector) =>
        Effect.flip(connector.authorize(mobile()))
      )
      expect(result._tag).toBe(tag)
    })
  )

  it.effect("reports the credentials failing when the channel cannot be claimed", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock([channelRoute([{ status: 401, body: "" }])], (connector) =>
        Effect.flip(connector.authorize(mobile()))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )
})

describe("KkiaPay webhook secret", () => {
  it.effect("accepts the dashboard secret", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock([], (connector) => connector.verifyWebhook(webhook(callbackBody())))
      expect(result).toBeUndefined()
    })
  )

  it.effect("rejects a different secret", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(connector.verifyWebhook(webhook(callbackBody(), { headers: { "x-kkiapay-secret": "wrong" } })))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )

  it.effect("rejects a callback with no secret", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(connector.verifyWebhook(webhook(callbackBody(), { headers: {} })))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )
})

describe("KkiaPay callback", () => {
  it.effect("confirms the transaction with the API and reports the attempt by partnerId", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock(
        [statusRoute([{ body: JSON.stringify({ status: "SUCCESS", amount: 1500, partnerId: "attempt-1", transactionId }) }])],
        (connector) => connector.parseWebhook(webhook(callbackBody()))
      )
      expect(result._tag).toBe("payment")
      if (result._tag === "payment") {
        expect(result.reference).toBe(connectorReference("attempt-1"))
        expect(result.providerReference).toBe(connectorReference(transactionId))
        expect(result.status._tag).toBe("captured")
        if (result.status._tag === "captured") {
          expect(result.status.amount).toEqual(xof(1500n))
        }
        expect(result.rawType).toBe("transaction.success")
        expect(result.eventId).toBe(`${transactionId}:SUCCESS`)
      }
      const sent = requestAt(received, 0)
      expect(sent.url).toBe(statusUrl)
      expect(sent.headers["x-api-key"]).toBe(config.publicKey)
      expect(sent.headers["x-private-key"]).toBe(config.privateKey)
      expect(sent.headers["x-secret-key"]).toBe(config.secretKey)
      expect(bodyOf(sent, transactionBody)).toEqual({ transactionId })
    })
  )

  it.effect("takes the outcome from the API, never from the callback body", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [statusRoute([{ body: JSON.stringify({ status: "SUCCESS", amount: 1500 }) }])],
        (connector) =>
          connector.parseWebhook(
            webhook(
              callbackBody({
                event: "transaction.failed",
                isPaymentSucces: false,
                failureCode: "insufficient_fund"
              })
            )
          )
      )
      expect(result._tag).toBe("payment")
      if (result._tag === "payment") {
        expect(result.status._tag).toBe("captured")
      }
    })
  )

  it.effect("rejects the callback when the confirmed amount is not the attempt amount", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [statusRoute([{ body: JSON.stringify({ status: "SUCCESS", amount: 1400 }) }])],
        (connector) => Effect.flip(connector.parseWebhook(webhook(callbackBody())))
      )
      expect(result._tag).toBe("ConnectorUnexpectedResponse")
    })
  )

  it.effect("rejects the callback when the transaction cannot be confirmed", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock([statusRoute([{ status: 404, body: "" }])], (connector) =>
        Effect.flip(connector.parseWebhook(webhook(callbackBody())))
      )
      expect(result._tag).toBe("ConnectorUnexpectedResponse")
    })
  )
})

describe("KkiaPay sync", () => {
  it.effect("stays pending while the reference is still the attempt id", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock([statusRoute([{ status: 404, body: "" }])], (connector) =>
        connector.sync({ reference: connectorReference("attempt-1") })
      )
      expect(result.status._tag).toBe("pending")
    })
  )

  it.effect("stays pending when the API answers that it does not know the transaction", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [statusRoute([{ body: JSON.stringify({ status: "TRANSACTION_NOT_FOUND" }) }])],
        (connector) => connector.sync({ reference: connectorReference("attempt-1") })
      )
      expect(result.status._tag).toBe("pending")
    })
  )

  it.effect("reports the confirmed transaction as captured with its amount", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [statusRoute([{ body: JSON.stringify({ status: "SUCCESS", amount: 1500, fees: 20 }) }])],
        (connector) => connector.sync({ reference: connectorReference(transactionId) })
      )
      expect(result.status._tag).toBe("captured")
      expect(result.fee).toEqual(xof(20n))
      if (result.status._tag === "captured") {
        expect(result.status.amount).toEqual(xof(1500n))
        expect(result.status.rawStatus).toBe("SUCCESS")
      }
    })
  )

  it.effect("maps a failed transaction through the decline table", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [statusRoute([{ body: JSON.stringify({ status: "FAILED", amount: 1500, reason: "insufficient_fund" }) }])],
        (connector) => connector.sync({ reference: connectorReference(transactionId) })
      )
      expect(result.status._tag).toBe("declined")
      if (result.status._tag === "declined") {
        expect(result.status.declineCode).toBe("insufficient_funds")
      }
    })
  )

  it.effect("maps a status it does not know to ConnectorUnexpectedResponse", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [statusRoute([{ body: JSON.stringify({ status: "QUANTUM", amount: 1500 }) }])],
        (connector) => Effect.flip(connector.sync({ reference: connectorReference(transactionId) }))
      )
      expect(result._tag).toBe("ConnectorUnexpectedResponse")
    })
  )
})

describe("KkiaPay refund", () => {
  it.effect("reverts the full transaction with its transaction id", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock(
        [
          statusRoute([{ body: JSON.stringify({ status: "SUCCESS", amount: 1500 }) }]),
          revertRoute([{ body: JSON.stringify({ status: "SUCCESS" }) }])
        ],
        (connector) => connector.refund(refundRequest())
      )
      expect(result._tag).toBe("refunded")
      if (result._tag === "refunded") {
        expect(result.amount).toEqual(xof(1500n))
        expect(result.refundReference).toBe(connectorReference(transactionId))
      }
      const sent = requestAt(received, 1)
      expect(sent.url).toBe(revertUrl)
      expect(sent.headers["x-private-key"]).toBe(config.privateKey)
      expect(bodyOf(sent, transactionBody)).toEqual({ transactionId })
    })
  )

  it.effect("refuses a partial refund and never reaches the revert call", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock(
        [statusRoute([{ body: JSON.stringify({ status: "SUCCESS", amount: 1500 }) }])],
        (connector) => Effect.flip(connector.refund(refundRequest({ amount: xof(500n) })))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("amount")
      }
      expect(received).toHaveLength(1)
    })
  )
})

describe("KkiaPay capture and void", () => {
  it.effect("refuses a capture because mobile money is captured at once", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(
          connector.capture({
            paymentId,
            reference: connectorReference(transactionId),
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
        Effect.flip(
          connector.void({
            paymentId,
            reference: connectorReference(transactionId),
            idempotencyKey: "void-1"
          })
        )
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      expect(received).toEqual([])
    })
  )
})
