import { createHash, createSign, generateKeyPairSync } from "node:crypto"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import type { HttpClient } from "effect/http"
import {
  ConnectorAccountId,
  PaymentId,
  RefundId,
  makeMoney
} from "@zepay/domain"
import type { CurrencyCode, Money } from "@zepay/domain"
import type { ConnectorShape } from "../src/Connector.ts"
import { connectorReference, countryCode } from "../src/protocol.ts"
import type { AuthorizeRequest, RefundRequest, WebhookRequest } from "../src/protocol.ts"
import {
  makePawapayConnector,
  pawapayFailureRows,
  pawapayProviderRows,
  uuidFromKey
} from "../src/pawapay/index.ts"
import type { PawapayConfig } from "../src/pawapay/index.ts"
import { makeMockHttpClient } from "../src/testkit/http.ts"
import type { MockResponse, MockRoute, PendingRoute, RecordedRequest } from "../src/testkit/http.ts"
import { makeNodeFixtureLoader } from "../src/testkit/node.ts"

const config: PawapayConfig = { apiToken: "pp_test_token_not_real" }

const fixtures = makeNodeFixtureLoader(fileURLToPath(new URL("./fixtures/pawapay/", import.meta.url)))

const paymentId = Schema.decodeSync(PaymentId)("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const refundId = Schema.decodeSync(RefundId)("ref_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const connectorAccountId = Schema.decodeSync(ConnectorAccountId)("ca_01ARZ3NDEKTSV4RRFFQ69G5FAV")

const depositUrl = "https://api.pawapay.io/v2/deposits"
const depositPath = /\/v2\/deposits\/[^/]+$/
const refundUrl = "https://api.pawapay.io/v2/refunds"
const refundPath = /\/v2\/refunds\/[^/]+$/

const xof = (amount: bigint): Money => makeMoney(amount, "XOF")
const ghs = (amount: bigint): Money => makeMoney(amount, "GHS")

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
  reference: connectorReference("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV"),
  amount: xof(500n),
  idempotencyKey: "refund-attempt-1",
  ...overrides
})

const OutgoingDeposit = Schema.Struct({
  depositId: Schema.String,
  amount: Schema.String,
  currency: Schema.String,
  payer: Schema.Struct({
    type: Schema.String,
    accountDetails: Schema.Struct({ phoneNumber: Schema.String, provider: Schema.String })
  }),
  customerMessage: Schema.optional(Schema.String)
})

type OutgoingDeposit = typeof OutgoingDeposit.Type

const bodyOf = (request: RecordedRequest): OutgoingDeposit =>
  Schema.decodeSync(Schema.fromJsonString(OutgoingDeposit))(request.body)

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
    const connector = makePawapayConnector(config)
    const result = yield* use(connector).pipe(Effect.provide(mock.layer))
    const received = yield* mock.received
    const pending = yield* mock.pending
    return { result, received, pending }
  })

const depositRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: depositUrl,
  responses
})

const readDepositRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "GET",
  url: depositPath,
  responses
})

const refundRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: refundUrl,
  responses
})

const readRefundRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "GET",
  url: refundPath,
  responses
})

const rejectedBody = (failureCode: string): string =>
  JSON.stringify({
    depositId: "dep_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    status: "REJECTED",
    failureReason: { failureCode, failureMessage: `pawaPay said ${failureCode}` }
  })

const currencyByCountry = new Map<string, CurrencyCode>([
  ["BJ", "XOF"],
  ["CI", "XOF"],
  ["SN", "XOF"],
  ["BF", "XOF"],
  ["GH", "GHS"],
  ["KE", "KES"],
  ["CM", "XAF"],
  ["NG", "NGN"],
  ["RW", "RWF"],
  ["ZM", "ZMW"]
])

describe("pawaPay capabilities", () => {
  it("declares mobile money on eight currencies with an asymmetric webhook", () => {
    const connector = makePawapayConnector(config)
    expect(connector.capabilities.connector).toBe("pawapay")
    expect(connector.capabilities.methods).toEqual(["mobile_money"])
    expect(connector.capabilities.currencies).toEqual(["XOF", "XAF", "GHS", "KES", "NGN", "RWF", "UGX", "ZMW"])
    expect(connector.capabilities.countries).toEqual([
      "BJ",
      "CI",
      "SN",
      "BF",
      "CM",
      "GH",
      "KE",
      "NG",
      "RW",
      "UG",
      "ZM"
    ])
    expect(connector.capabilities.webhook).toBe("asymmetric_signature")
    expect(connector.capabilities.captureModes).toEqual(["automatic"])
    expect(connector.capabilities.partialRefund).toBe(true)
    expect(connector.capabilities.voidAuthorization).toBe(false)
    expect(connector.capabilities.sync).toBe(true)
  })
})

describe("pawaPay authorize", () => {
  it.effect("starts a deposit with a deterministic id and asks the shopper to confirm on the phone", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("deposit-accepted.json")
      const { result, received, pending } = yield* withMock([depositRoute([{ body }])], (connector) =>
        connector.authorize(mobile({ description: "Order 1042" }))
      )

      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.reference).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
        expect(result.nextAction._tag).toBe("await_mobile_confirmation")
        expect(result.rawStatus).toBe("ACCEPTED")
        expect(result.amount).toEqual(xof(1500n))
      }

      const request = requestAt(received, 0)
      expect(request.method).toBe("POST")
      expect(request.url).toBe(depositUrl)
      expect(request.headers["authorization"]).toBe(`Bearer ${config.apiToken}`)
      expect(bodyOf(request)).toMatchObject({
        amount: "1500",
        currency: "XOF",
        payer: { type: "MMO", accountDetails: { phoneNumber: "22997000000", provider: "MTN_MOMO_BEN" } },
        customerMessage: "Order 1042"
      })
      expectDrained(pending)
    })
  )

  it.effect("writes a decimal amount with no trailing zeros", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("deposit-accepted.json")
      const { received } = yield* withMock([depositRoute([{ body }])], (connector) =>
        connector.authorize(
          mobile({
            amount: ghs(10_050n),
            country: countryCode("GH"),
            paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "0551234987" }
          })
        )
      )
      expect(bodyOf(requestAt(received, 0))).toMatchObject({
        amount: "100.5",
        currency: "GHS",
        payer: { accountDetails: { provider: "MTN_MOMO_GHA" } }
      })
    })
  )

  it.effect.each(pawapayProviderRows)("sends the $code code for $network in $country", (row) =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("deposit-accepted.json")
      const currency = currencyByCountry.get(row.country) ?? "XOF"
      const { received } = yield* withMock([depositRoute([{ body }])], (connector) =>
        connector.authorize(
          mobile({
            amount: makeMoney(1000n, currency),
            country: row.country,
            paymentMethod: { _tag: "mobile_money", provider: row.network, phoneNumber: "+22997000000" }
          })
        )
      )
      expect(bodyOf(requestAt(received, 0)).payer.accountDetails.provider).toBe(row.code)
    })
  )

  it.effect("reads the deposit back when pawaPay ignores a duplicate id", () =>
    Effect.gen(function*() {
      const duplicate = JSON.stringify({ status: "DUPLICATE_IGNORED" })
      const completed = yield* fixtures.text("deposit-found-completed.json")
      const { result, received } = yield* withMock(
        [depositRoute([{ body: duplicate }]), readDepositRoute([{ body: completed }])],
        (connector) => connector.authorize(mobile())
      )

      expect(result._tag).toBe("authorized")
      if (result._tag === "authorized") {
        expect(result.amount).toEqual(xof(1500n))
        expect(result.captured).toBe(true)
        expect(result.rawStatus).toBe("COMPLETED")
      }
      expect(received).toHaveLength(2)
      expect(requestAt(received, 1).method).toBe("GET")
      expect(requestAt(received, 1).url).toMatch(depositPath)
    })
  )

  it.effect("reads the deposit after an HTTP 500 and reports the provider unavailable when it is missing", () =>
    Effect.gen(function*() {
      const missing = yield* fixtures.text("deposit-not-found.json")
      const { result } = yield* withMock(
        [depositRoute([{ status: 500, body: "" }]), readDepositRoute([{ body: missing }])],
        (connector) => Effect.flip(connector.authorize(mobile()))
      )
      expect(result._tag).toBe("ConnectorUnavailable")
    })
  )

  it.effect("reads the deposit after an HTTP 500 and uses it when it exists", () =>
    Effect.gen(function*() {
      const processing = yield* fixtures.text("deposit-found-processing.json")
      const { result } = yield* withMock(
        [depositRoute([{ status: 500, body: "" }]), readDepositRoute([{ body: processing }])],
        (connector) => connector.authorize(mobile())
      )
      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.rawStatus).toBe("PROCESSING")
      }
    })
  )

  it.effect("refuses a network pawaPay has no code for", () =>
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

  it.effect("refuses mobile money when the currency does not name the country", () =>
    Effect.gen(function*() {
      const request: AuthorizeRequest = {
        paymentId,
        connectorAccountId,
        amount: xof(1500n),
        captureMode: "automatic",
        paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "+229 97 00 00 00" },
        idempotencyKey: "attempt-1",
        metadata: {}
      }
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(connector.authorize(request))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("country")
      }
      expect(received).toEqual([])
    })
  )

  it.effect("refuses a payment method that is not mobile money", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(
          connector.authorize(
            mobile({
              paymentMethod: { _tag: "bank_transfer" }
            })
          )
        )
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("paymentMethod")
      }
      expect(received).toEqual([])
    })
  )

  it.effect("reuses the same deposit id when the same attempt is retried", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("deposit-accepted.json")
      const { received } = yield* withMock([depositRoute([{ body }, { body }])], (connector) =>
        Effect.flatMap(connector.authorize(mobile()), () => connector.authorize(mobile()))
      )
      expect(bodyOf(requestAt(received, 0)).depositId).toBe(bodyOf(requestAt(received, 1)).depositId)
    })
  )
})

describe("pawaPay failure codes", () => {
  it.effect.each(pawapayFailureRows)("maps $rawCode as the table says", (row) =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [depositRoute([{ body: rejectedBody(row.rawCode) }])],
        (connector) => Effect.result(connector.authorize(mobile()))
      )

      switch (row.failure._tag) {
        case "pending":
          expect(result._tag).toBe("Success")
          if (result._tag === "Success") {
            expect(result.success._tag).toBe("requires_action")
          }
          return
        case "declined":
          expect(result._tag).toBe("Failure")
          if (result._tag === "Failure") {
            expect(result.failure._tag).toBe("ConnectorDeclined")
            if (result.failure._tag === "ConnectorDeclined") {
              expect(result.failure.declineCode).toBe(row.failure.declineCode)
              expect(result.failure.rawCode).toBe(row.rawCode)
            }
          }
          return
        case "invalid":
          expect(result._tag).toBe("Failure")
          if (result._tag === "Failure") {
            expect(result.failure._tag).toBe("ConnectorInvalidRequest")
            if (result.failure._tag === "ConnectorInvalidRequest") {
              expect(result.failure.field).toBe(row.failure.field)
            }
          }
          return
        case "unavailable":
          expect(result._tag).toBe("Failure")
          if (result._tag === "Failure") {
            expect(result.failure._tag).toBe("ConnectorUnavailable")
          }
          return
        case "auth":
          expect(result._tag).toBe("Failure")
          if (result._tag === "Failure") {
            expect(result.failure._tag).toBe("ConnectorAuthFailed")
          }
      }
    })
  )

  it.effect("folds an unknown code to generic_decline", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [depositRoute([{ body: rejectedBody("SOMETHING_NEW") }])],
        (connector) => Effect.flip(connector.authorize(mobile()))
      )
      expect(result._tag).toBe("ConnectorDeclined")
      if (result._tag === "ConnectorDeclined") {
        expect(result.declineCode).toBe("generic_decline")
      }
    })
  )

  it("keeps every failure code once", () => {
    const codes = pawapayFailureRows.map((row) => row.rawCode)
    expect(new Set(codes).size).toBe(codes.length)
    expect(pawapayFailureRows).toHaveLength(15)
  })
})

describe("pawaPay sync", () => {
  it.effect("reports a completed deposit as captured with its amount", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("deposit-found-completed.json")
      const { result } = yield* withMock([readDepositRoute([{ body }])], (connector) =>
        connector.sync({ reference: connectorReference("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV") })
      )
      expect(result.status._tag).toBe("captured")
      if (result.status._tag === "captured") {
        expect(result.status.amount).toEqual(xof(1500n))
        expect(result.status.rawStatus).toBe("COMPLETED")
      }
    })
  )

  it.effect("reports a failed deposit as a decline with the mapped code", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("deposit-found-failed.json")
      const { result } = yield* withMock([readDepositRoute([{ body }])], (connector) =>
        connector.sync({ reference: connectorReference("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV") })
      )
      expect(result.status._tag).toBe("declined")
      if (result.status._tag === "declined") {
        expect(result.status.declineCode).toBe("insufficient_funds")
        expect(result.status.rawCode).toBe("INSUFFICIENT_BALANCE")
      }
    })
  )

  it.effect.each(["ACCEPTED", "PROCESSING", "IN_RECONCILIATION"])(
    "reports a %s deposit as pending",
    (status) =>
      Effect.gen(function*() {
        const body = JSON.stringify({ status: "FOUND", data: { status } })
        const { result } = yield* withMock([readDepositRoute([{ body }])], (connector) =>
          connector.sync({ reference: connectorReference("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV") })
        )
        expect(result.status._tag).toBe("pending")
        if (result.status._tag === "pending") {
          expect(result.status.rawStatus).toBe(status)
        }
      })
  )

  it.effect("maps an unknown deposit to ConnectorInvalidRequest", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("deposit-not-found.json")
      const { result } = yield* withMock([readDepositRoute([{ body }])], (connector) =>
        Effect.flip(connector.sync({ reference: connectorReference("dep_missing") }))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("reference")
      }
    })
  )

  it.effect("maps a status it does not know to ConnectorUnexpectedResponse", () =>
    Effect.gen(function*() {
      const body = JSON.stringify({ status: "FOUND", data: { status: "QUANTUM" } })
      const { result } = yield* withMock([readDepositRoute([{ body }])], (connector) =>
        Effect.flip(connector.sync({ reference: connectorReference("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV") }))
      )
      expect(result._tag).toBe("ConnectorUnexpectedResponse")
    })
  )
})

describe("pawaPay refund", () => {
  it.effect("starts a refund with a deterministic id", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("refund-accepted.json")
      const { result, received } = yield* withMock([refundRoute([{ body }])], (connector) =>
        connector.refund(refundRequest())
      )
      expect(result._tag).toBe("refunded")
      if (result._tag === "refunded") {
        expect(result.amount).toEqual(xof(500n))
        expect(result.rawStatus).toBe("ACCEPTED")
        expect(result.reference).toBe(connectorReference("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV"))
      }
      const request = requestAt(received, 0)
      expect(request.url).toBe(refundUrl)
      const sent = Schema.decodeSync(
        Schema.fromJsonString(
          Schema.Struct({
            refundId: Schema.String,
            depositId: Schema.String,
            amount: Schema.String,
            currency: Schema.String
          })
        )
      )(request.body)
      expect(sent.depositId).toBe("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV")
      expect(sent.amount).toBe("500")
      expect(sent.currency).toBe("XOF")
      expect(sent.refundId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    })
  )

  it.effect("reads a duplicate refund back", () =>
    Effect.gen(function*() {
      const duplicate = JSON.stringify({ status: "DUPLICATE_IGNORED" })
      const completed = yield* fixtures.text("refund-found-completed.json")
      const { result } = yield* withMock(
        [refundRoute([{ body: duplicate }]), readRefundRoute([{ body: completed }])],
        (connector) => connector.refund(refundRequest())
      )
      expect(result._tag).toBe("refunded")
      if (result._tag === "refunded") {
        expect(result.amount).toEqual(xof(500n))
        expect(result.rawStatus).toBe("COMPLETED")
      }
    })
  )

  it.effect("maps a refund the provider refuses to ConnectorInvalidRequest", () =>
    Effect.gen(function*() {
      const body = JSON.stringify({
        status: "REJECTED",
        failureReason: { failureCode: "DEPOSIT_ALREADY_REFUNDED", failureMessage: "Already refunded" }
      })
      const { result } = yield* withMock([refundRoute([{ body }])], (connector) =>
        Effect.flip(connector.refund(refundRequest()))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("refund")
      }
    })
  )

  it.effect("reports a completed refund as succeeded", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("refund-found-completed.json")
      const { result } = yield* withMock([readRefundRoute([{ body }])], (connector) =>
        connector.syncRefund({
          refundId,
          reference: connectorReference("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV"),
          refundReference: "ref_01ARZ3NDEKTSV4RRFFQ69G5FAV"
        })
      )
      expect(result._tag).toBe("succeeded")
      if (result._tag === "succeeded") {
        expect(result.amount).toEqual(xof(500n))
        expect(result.rawStatus).toBe("COMPLETED")
      }
    })
  )

  it.effect("reports a processing refund as pending", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("refund-found-processing.json")
      const { result } = yield* withMock([readRefundRoute([{ body }])], (connector) =>
        connector.syncRefund({
          refundId,
          reference: connectorReference("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV"),
          refundReference: "ref_01ARZ3NDEKTSV4RRFFQ69G5FAV"
        })
      )
      expect(result._tag).toBe("pending")
    })
  )

  it.effect("reports a failed refund with the error that explains it", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("refund-found-failed.json")
      const { result } = yield* withMock([readRefundRoute([{ body }])], (connector) =>
        connector.syncRefund({
          refundId,
          reference: connectorReference("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV"),
          refundReference: "ref_01ARZ3NDEKTSV4RRFFQ69G5FAV"
        })
      )
      expect(result._tag).toBe("failed")
      if (result._tag === "failed") {
        expect(result.error._tag).toBe("ConnectorDeclined")
        if (result.error._tag === "ConnectorDeclined") {
          expect(result.error.declineCode).toBe("processing_error")
        }
      }
    })
  )

  it.effect("maps an unknown refund to ConnectorInvalidRequest", () =>
    Effect.gen(function*() {
      const body = yield* fixtures.text("refund-not-found.json")
      const { result } = yield* withMock([readRefundRoute([{ body }])], (connector) =>
        Effect.flip(
          connector.syncRefund({
            refundId,
            reference: connectorReference("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV"),
            refundReference: "ref_missing"
          })
        )
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("refundReference")
      }
    })
  )
})

describe("pawaPay capture and void", () => {
  it.effect("refuses a capture because mobile money is captured at once", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(
          connector.capture({
            paymentId,
            reference: connectorReference("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV"),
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
            reference: connectorReference("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV"),
            idempotencyKey: "void-1"
          })
        )
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      expect(received).toEqual([])
    })
  )
})

const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString()
const keyUrl = "https://api.pawapay.io/v2/public-key/http"

const signedWebhook = (rawBody: string, created: number, overrides: Partial<WebhookRequest> = {}): WebhookRequest => {
  const url = "https://merchant.example/webhooks/pawapay/ca_01ARZ3NDEKTSV4RRFFQ69G5FAV"
  const digest = `sha-512=:${createHash("sha512").update(rawBody).digest("base64")}:`
  const inner = `("content-digest" "@method" "@target-uri");created=${created};keyid="key-1";alg="ecdsa-p256-sha256"`
  const base = [
    `"content-digest": ${digest}`,
    `"@method": POST`,
    `"@target-uri": ${url}`,
    `"@signature-params": ${inner}`
  ].join("\n")
  const signature = createSign("sha256").update(base).sign(privateKey).toString("base64")
  return {
    rawBody,
    headers: {
      "content-digest": digest,
      "signature-input": `sig1=${inner}`,
      signature: `sig1=:${signature}:`
    },
    method: "POST",
    url,
    ...overrides
  }
}

const publicKeyRoute = (): MockRoute => ({
  method: "GET",
  url: keyUrl,
  responses: [{ body: JSON.stringify([{ id: "key-1", key: publicPem }]) }]
})

describe("pawaPay webhooks", () => {
  it.effect("accepts a signed callback and checks the digest", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const rawBody = yield* fixtures.text("webhook-deposit.json")
      const { result } = yield* withMock([publicKeyRoute()], (connector) =>
        connector.verifyWebhook(signedWebhook(rawBody, Math.floor(now / 1000)))
      )
      expect(result).toBeUndefined()
    })
  )

  it.effect("rejects a tampered body", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const rawBody = yield* fixtures.text("webhook-deposit.json")
      const request = signedWebhook(rawBody, Math.floor(now / 1000))
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(connector.verifyWebhook({ ...request, rawBody: `${rawBody} ` }))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )

  it.effect("rejects a signature that does not verify against the public key", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const rawBody = yield* fixtures.text("webhook-deposit.json")
      const request = signedWebhook(rawBody, Math.floor(now / 1000))
      const badSignature = createSign("sha256").update("not the signature base").sign(privateKey).toString("base64")
      const { result } = yield* withMock([publicKeyRoute()], (connector) =>
        Effect.flip(
          connector.verifyWebhook({
            ...request,
            headers: { ...request.headers, signature: `sig1=:${badSignature}:` }
          })
        )
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )

  it.effect("rejects a stale signature", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const rawBody = yield* fixtures.text("webhook-deposit.json")
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(connector.verifyWebhook(signedWebhook(rawBody, Math.floor(now / 1000) - 400)))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )

  it.effect("accepts a callback with no Content-Digest, because the status comes from the API", () =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook-deposit.json")
      const { result, received } = yield* withMock([], (connector) =>
        connector.verifyWebhook({ rawBody, headers: {} })
      )
      expect(result).toBeUndefined()
      expect(received).toEqual([])
    })
  )

  it.effect("parses the deposit id and confirms the status with the API, not the body", () =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook-deposit.json")
      const processing = yield* fixtures.text("deposit-found-processing.json")
      const { result } = yield* withMock([readDepositRoute([{ body: processing }])], (connector) =>
        connector.parseWebhook({ rawBody, headers: {} })
      )
      expect(result._tag).toBe("payment")
      if (result._tag === "payment") {
        expect(result.reference).toBe(connectorReference("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV"))
        expect(result.status._tag).toBe("pending")
        expect(result.rawType).toBe("deposit.COMPLETED")
        expect(result.eventId).toBe("dep_01ARZ3NDEKTSV4RRFFQ69G5FAV:COMPLETED")
      }
    })
  )

  it.effect("refuses a callback with no deposit id", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(connector.parseWebhook({ rawBody: JSON.stringify({ status: "COMPLETED" }), headers: {} }))
      )
      expect(result._tag).toBe("ConnectorUnexpectedResponse")
    })
  )
})

describe("pawaPay deposit ids", () => {
  it.effect("derives the same UUID from the same key and different ones from different keys", () =>
    Effect.gen(function*() {
      const first = yield* uuidFromKey("attempt-1")
      const second = yield* uuidFromKey("attempt-1")
      const other = yield* uuidFromKey("attempt-2")
      expect(first).toBe(second)
      expect(other).not.toBe(first)
      expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    })
  )
})
