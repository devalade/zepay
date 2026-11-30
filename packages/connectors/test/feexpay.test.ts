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
  Timestamp,
  TokenId,
  makeMoney
} from "@zepay/domain"
import type { Money } from "@zepay/domain"
import type { ConnectorShape } from "../src/Connector.ts"
import { connectorReference, countryCode } from "../src/protocol.ts"
import type { AuthorizeRequest, RefundRequest, WebhookRequest } from "../src/protocol.ts"
import {
  feexpayDeliveryHeader,
  feexpayFailureRows,
  feexpayNetworkRows,
  feexpaySignatureHeader,
  feexpayTimestampHeader,
  makeFeexpayConnector
} from "../src/feexpay/index.ts"
import type { FeexpayConfig } from "../src/feexpay/index.ts"
import { makeMockHttpClient } from "../src/testkit/http.ts"
import type { MockResponse, MockRoute, PendingRoute, RecordedRequest } from "../src/testkit/http.ts"
import { makeNodeFixtureLoader } from "../src/testkit/node.ts"

const config: FeexpayConfig = {
  apiKey: "test_key_feexpay_not_real",
  shopId: "shop_feexpay_not_real",
  webhookSecret: "fxp_whsec_not_real"
}

const fixtures = makeNodeFixtureLoader(fileURLToPath(new URL("./fixtures/feexpay/", import.meta.url)))

const paymentId = Schema.decodeSync(PaymentId)("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const refundId = Schema.decodeSync(RefundId)("ref_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const connectorAccountId = Schema.decodeSync(ConnectorAccountId)("ca_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const token = Schema.decodeSync(TokenId)("tok_01ARZ3NDEKTSV4RRFFQ69G5FAV")

const baseUrl = "https://api-v2.feexpay.me"
const createBase = `${baseUrl}/api/transactions/public/requesttopay`
const statusPath = /\/api\/transactions\/public\/single\/status\/[^/]+$/

const xof = (amount: bigint): Money => makeMoney(amount, "XOF")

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

const shopperMetadata = {
  first_name: "Ada",
  last_name: "Okafor",
  email: "ada@example.com",
  phoneNumber: "+229 97 00 00 00",
  city: "Cotonou",
  zip: "00229"
}

const card = (overrides: Partial<AuthorizeRequest> = {}): AuthorizeRequest =>
  mobile({ paymentMethod: { _tag: "card", token }, metadata: shopperMetadata, ...overrides })

const withoutCountry = (): AuthorizeRequest => {
  const { country: _country, ...rest } = mobile()
  return rest
}

const cardWithoutCountry = (): AuthorizeRequest => {
  const { country: _country, ...rest } = card()
  return rest
}

const refundRequest = (): RefundRequest => ({
  paymentId,
  refundId,
  reference: connectorReference("fxp_ref_1"),
  amount: xof(500n),
  idempotencyKey: "refund-attempt-1"
})

const OutgoingMobile = Schema.Struct({
  amount: Schema.Number,
  phoneNumber: Schema.String,
  shop: Schema.String,
  description: Schema.String,
  callback_info: Schema.String,
  first_name: Schema.optional(Schema.String),
  last_name: Schema.optional(Schema.String),
  email: Schema.optional(Schema.String),
  return_url: Schema.optional(Schema.String),
  cancel_url: Schema.optional(Schema.String)
})

type OutgoingMobile = typeof OutgoingMobile.Type

const OutgoingCard = Schema.Struct({
  shop: Schema.String,
  amount: Schema.String,
  currency: Schema.String,
  first_name: Schema.String,
  last_name: Schema.String,
  email: Schema.String,
  phoneNumber: Schema.String,
  city: Schema.String,
  zip: Schema.String,
  country: Schema.String,
  description: Schema.String,
  callback_info: Schema.String
})

type OutgoingCard = typeof OutgoingCard.Type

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
    const connector = makeFeexpayConnector(config)
    const result = yield* use(connector).pipe(Effect.provide(mock.layer))
    const received = yield* mock.received
    const pending = yield* mock.pending
    return { result, received, pending }
  })

const createRoute = (network: string, responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: `${createBase}/${network}`,
  responses
})

const cardRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: `${createBase}/init`,
  responses
})

const statusRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "GET",
  url: statusPath,
  responses
})

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe("FeexPay capabilities", () => {
  it("declares mobile money and cards on XOF and XAF with an HMAC webhook", () => {
    const connector = makeFeexpayConnector(config)
    expect(connector.capabilities.connector).toBe("feexpay")
    expect(connector.capabilities.methods).toEqual(["mobile_money", "card"])
    expect(connector.capabilities.currencies).toEqual(["XOF", "XAF"])
    expect(connector.capabilities.countries).toEqual(["BJ", "CI", "SN", "TG", "CG"])
    expect(connector.capabilities.webhook).toBe("hmac_sha256")
    expect(connector.capabilities.captureModes).toEqual(["automatic"])
    expect(connector.capabilities.partialRefund).toBe(false)
    expect(connector.capabilities.voidAuthorization).toBe(false)
    expect(connector.capabilities.sync).toBe(true)
  })

  it("names the network code for every documented country and network pair", () => {
    expect(feexpayNetworkRows.map((row) => `${row.network}:${row.country}:${row.code}`)).toEqual([
      "mtn:BJ:mtn",
      "moov:BJ:moov",
      "celtiis:BJ:celtiis_bj",
      "mtn:CI:mtn_ci",
      "moov:CI:moov_ci",
      "wave:CI:wave_ci",
      "orange:CI:orange_ci",
      "mtn:CG:mtn_cg",
      "wave:SN:wave_sn",
      "orange:SN:orange_sn",
      "free:SN:free_sn",
      "togocom:TG:togocom_tg",
      "moov:TG:moov_tg"
    ])
  })
})

describe("FeexPay authorize mobile money", () => {
  it.effect("starts a request to pay and reports an automatic capture", () =>
    Effect.gen(function*() {
      const answer = yield* fixtures.text("requesttopay-successful.json")
      const { result, received, pending } = yield* withMock(
        [createRoute("mtn", [{ body: answer }])],
        (connector) => connector.authorize(mobile())
      )

      expect(result._tag).toBe("authorized")
      if (result._tag === "authorized") {
        expect(result.reference).toBe(connectorReference("fxp_ref_1"))
        expect(result.amount).toEqual(xof(1500n))
        expect(result.captured).toBe(true)
        expect(result.rawStatus).toBe("SUCCESSFUL")
      }

      const create = requestAt(received, 0)
      expect(create.method).toBe("POST")
      expect(create.url).toBe(`${createBase}/mtn`)
      expect(create.headers["authorization"]).toBe(`Bearer ${config.apiKey}`)
      expect(create.headers["idempotency-key"]).toMatch(uuidPattern)
      expect(bodyOf(create, OutgoingMobile)).toMatchObject({
        amount: 1500,
        phoneNumber: "22997000000",
        shop: config.shopId,
        description: "Order 1042",
        callback_info: String(paymentId)
      })
      expectDrained(pending)
    })
  )

  it.effect("waits for the payer to confirm on the phone", () =>
    Effect.gen(function*() {
      const answer = yield* fixtures.text("requesttopay-pending.json")
      const { result } = yield* withMock([createRoute("mtn", [{ body: answer }])], (connector) =>
        connector.authorize(mobile())
      )
      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.nextAction).toEqual({
          _tag: "await_mobile_confirmation",
          message: "Confirm the payment on your phone to complete this payment"
        })
      }
    })
  )

  it.effect("sends Wave and Orange to the payment page when one is returned", () =>
    Effect.gen(function*() {
      const answer = yield* fixtures.text("requesttopay-pending-wave.json")
      const { result, received } = yield* withMock([createRoute("wave_ci", [{ body: answer }])], (connector) =>
        connector.authorize(
          mobile({
            paymentMethod: { _tag: "mobile_money", provider: "wave", phoneNumber: "+225 07 00 00 00" },
            country: countryCode("CI")
          })
        )
      )
      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.nextAction).toEqual({
          _tag: "redirect_to_url",
          url: "https://pay.feexpay.me/wave/fxp_ref_3",
          returnUrl: "https://shop.example/return"
        })
      }
      const body = bodyOf(requestAt(received, 0), OutgoingMobile)
      expect(body.return_url).toBe("https://shop.example/return")
      expect(body.cancel_url).toBe("https://shop.example/return")
    })
  )

  it.effect("keeps a retried attempt on the same idempotency key", () =>
    Effect.gen(function*() {
      const first = yield* fixtures.text("requesttopay-pending.json")
      const second = yield* fixtures.text("requesttopay-pending.json")
      const { received } = yield* withMock(
        [createRoute("mtn", [{ body: first }, { body: second }])],
        (connector) => Effect.gen(function*() {
          yield* connector.authorize(mobile())
          yield* connector.authorize(mobile())
        })
      )
      expect(requestAt(received, 0).headers["idempotency-key"]).toMatch(uuidPattern)
      expect(requestAt(received, 1).headers["idempotency-key"]).toBe(
        requestAt(received, 0).headers["idempotency-key"]
      )
    })
  )

  it.effect("cuts the description to forty characters", () =>
    Effect.gen(function*() {
      const answer = yield* fixtures.text("requesttopay-pending.json")
      const { received } = yield* withMock([createRoute("mtn", [{ body: answer }])], (connector) =>
        connector.authorize(mobile({ description: "A".repeat(60) }))
      )
      expect(bodyOf(requestAt(received, 0), OutgoingMobile).description).toHaveLength(40)
    })
  )

  it.effect.each([
    ["requesttopay-failed-balance.json", "ConnectorDeclined", "insufficient_funds"],
    ["requesttopay-failed-payer.json", "ConnectorInvalidRequest", undefined],
    ["requesttopay-failed-unknown.json", "ConnectorDeclined", "generic_decline"],
    ["requesttopay-failed-empty.json", "ConnectorDeclined", "generic_decline"]
  ] as const)("maps %s to %s", (row) =>
    Effect.gen(function*() {
      const [fixture, tag, declineCode] = row
      const answer = yield* fixtures.text(fixture)
      const { result } = yield* withMock([createRoute("mtn", [{ body: answer }])], (connector) =>
        Effect.flip(connector.authorize(mobile()))
      )
      expect(result._tag).toBe(tag)
      if (result._tag === "ConnectorDeclined" && declineCode !== undefined) {
        expect(result.declineCode).toBe(declineCode)
      }
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("phoneNumber")
      }
    })
  )

  it("has a mapped meaning for every failure row", () => {
    expect(feexpayFailureRows.map((row) => row.rawReason)).toEqual([
      "LOW_BALANCE_OR_PAYEE_LIMIT_REACHED_OR_NOT_ALLOWED",
      "PAYER_NOT_FOUND"
    ])
  })

  it.effect("refuses a network it has no code for", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(
          connector.authorize(
            mobile({ paymentMethod: { _tag: "mobile_money", provider: "mpesa", phoneNumber: "+22997000000" } })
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

  it.effect("refuses a mobile money payment with no country", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(connector.authorize(withoutCountry()))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("country")
      }
      expect(received).toEqual([])
    })
  )
})

describe("FeexPay authorize card", () => {
  it.effect("sends the shopper to the card page without the vault token", () =>
    Effect.gen(function*() {
      const answer = yield* fixtures.text("card-init.json")
      const { result, received } = yield* withMock([cardRoute([{ body: answer }])], (connector) =>
        connector.authorize(card())
      )

      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.reference).toBe(connectorReference("fxp_card_1"))
        expect(result.nextAction).toEqual({
          _tag: "redirect_to_url",
          url: "https://pay.feexpay.me/card/fxp_card_1",
          returnUrl: "https://shop.example/return"
        })
      }

      const create = requestAt(received, 0)
      expect(create.url).toBe(`${createBase}/init`)
      expect(create.body).not.toContain("tok_01ARZ3NDEKTSV4RRFFQ69G5FAV")
      expect(bodyOf(create, OutgoingCard)).toMatchObject({
        shop: config.shopId,
        amount: "1500",
        currency: "XOF",
        first_name: "Ada",
        last_name: "Okafor",
        email: "ada@example.com",
        phoneNumber: "22997000000",
        city: "Cotonou",
        zip: "00229",
        country: "BJ",
        description: "Order 1042",
        callback_info: String(paymentId)
      })
    })
  )

  it.effect.each([
    {
      field: "first_name",
      metadata: { last_name: "Okafor", email: "ada@example.com", phoneNumber: "+229 97 00 00 00", city: "Cotonou", zip: "00229" }
    },
    {
      field: "last_name",
      metadata: { first_name: "Ada", email: "ada@example.com", phoneNumber: "+229 97 00 00 00", city: "Cotonou", zip: "00229" }
    },
    {
      field: "email",
      metadata: { first_name: "Ada", last_name: "Okafor", phoneNumber: "+229 97 00 00 00", city: "Cotonou", zip: "00229" }
    },
    {
      field: "phoneNumber",
      metadata: { first_name: "Ada", last_name: "Okafor", email: "ada@example.com", city: "Cotonou", zip: "00229" }
    },
    {
      field: "city",
      metadata: { first_name: "Ada", last_name: "Okafor", email: "ada@example.com", phoneNumber: "+229 97 00 00 00", zip: "00229" }
    },
    {
      field: "zip",
      metadata: { first_name: "Ada", last_name: "Okafor", email: "ada@example.com", phoneNumber: "+229 97 00 00 00", city: "Cotonou" }
    }
  ] as const)(
    "refuses a card payment with no $field",
    ({ field, metadata }) =>
      Effect.gen(function*() {
        const { result, received } = yield* withMock([], (connector) =>
          Effect.flip(connector.authorize(card({ metadata })))
        )
        expect(result._tag).toBe("ConnectorInvalidRequest")
        if (result._tag === "ConnectorInvalidRequest") {
          expect(result.field).toBe(field)
        }
        expect(received).toEqual([])
      })
  )

  it.effect("refuses a card payment with no country", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(connector.authorize(cardWithoutCountry()))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("country")
      }
      expect(received).toEqual([])
    })
  )
})

describe("FeexPay HTTP failures", () => {
  it.effect.each([
    [401, JSON.stringify({ statusCode: 401, message: "Unauthorized", code: "UNAUTHORIZED" }), "ConnectorAuthFailed"],
    [429, JSON.stringify({ statusCode: 429, message: "Too many", code: "RATE_LIMIT_EXCEEDED" }), "ConnectorRateLimited"],
    [503, JSON.stringify({ statusCode: 503, message: "Down", code: "NETWORK_UNAVAILABLE" }), "ConnectorUnavailable"],
    [502, JSON.stringify({ statusCode: 502, message: "Bad gateway" }), "ConnectorUnavailable"],
    [422, JSON.stringify({ statusCode: 422, message: "Mismatch", code: "IDEMPOTENCY_PAYLOAD_MISMATCH" }), "ConnectorInvalidRequest"],
    [400, JSON.stringify({ statusCode: 400, message: "Bad request" }), "ConnectorInvalidRequest"]
  ] as const)("maps HTTP %s to %s", (row) =>
    Effect.gen(function*() {
      const [status, body, tag] = row
      const { result } = yield* withMock([createRoute("mtn", [{ status, body }])], (connector) =>
        Effect.flip(connector.authorize(mobile()))
      )
      expect(result._tag).toBe(tag)
    })
  )

  it.effect("asks for a short retry when the request is still in flight", () =>
    Effect.gen(function*() {
      const body = JSON.stringify({ statusCode: 409, message: "In progress", code: "IDEMPOTENCY_IN_PROGRESS" })
      const { result } = yield* withMock([createRoute("mtn", [{ status: 409, body }])], (connector) =>
        Effect.flip(connector.authorize(mobile()))
      )
      expect(result._tag).toBe("ConnectorRateLimited")
      if (result._tag === "ConnectorRateLimited") {
        expect(result.retryAfterMs).toBeLessThanOrEqual(1000)
      }
    })
  )
})

describe("FeexPay sync", () => {
  it.effect.each([
    ["status-successful.json", "captured", undefined],
    ["status-pending.json", "pending", undefined],
    ["status-in-pending-state.json", "pending", undefined],
    ["status-failed.json", "declined", "insufficient_funds"]
  ] as const)("maps %s to %s", (row) =>
    Effect.gen(function*() {
      const [fixture, tag, declineCode] = row
      const body = yield* fixtures.text(fixture)
      const { result } = yield* withMock([statusRoute([{ body }])], (connector) =>
        connector.sync({ reference: connectorReference("fxp_ref_1") })
      )
      expect(result.status._tag).toBe(tag)
      if (result.status._tag === "captured") {
        expect(result.status.amount).toEqual(xof(1500n))
      }
      if (result.status._tag === "declined" && declineCode !== undefined) {
        expect(result.status.declineCode).toBe(declineCode)
      }
    })
  )

  it.effect("maps a status it does not know to ConnectorUnexpectedResponse", () =>
    Effect.gen(function*() {
      const body = JSON.stringify({ reference: "fxp_ref_1", status: "QUANTUM" })
      const { result } = yield* withMock([statusRoute([{ body }])], (connector) =>
        Effect.flip(connector.sync({ reference: connectorReference("fxp_ref_1") }))
      )
      expect(result._tag).toBe("ConnectorUnexpectedResponse")
    })
  )

  it.effect("maps a 404 on the status endpoint to ConnectorUnexpectedResponse", () =>
    Effect.gen(function*() {
      const body = JSON.stringify({ statusCode: 404, message: "Not found", code: "NOT_FOUND" })
      const { result } = yield* withMock([statusRoute([{ status: 404, body }])], (connector) =>
        Effect.flip(connector.sync({ reference: connectorReference("missing") }))
      )
      expect(result._tag).toBe("ConnectorUnexpectedResponse")
    })
  )
})

describe("FeexPay refusals", () => {
  it.effect("refuses a refund because FeexPay only pays out", () =>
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
            reference: connectorReference("fxp_ref_1"),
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
        Effect.flip(connector.void({ paymentId, reference: connectorReference("fxp_ref_1"), idempotencyKey: "void-1" }))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      expect(received).toEqual([])
    })
  )
})

const deliveryId = "dlv_feexpay_1"

const signedWebhook = (
  rawBody: string,
  timestampSeconds: number,
  overrides: Partial<WebhookRequest> = {}
): WebhookRequest => ({
  rawBody,
  headers: {
    [feexpayTimestampHeader]: String(timestampSeconds),
    [feexpayDeliveryHeader]: deliveryId,
    [feexpaySignatureHeader]: `v1=${createHmac("sha256", config.webhookSecret)
      .update(`${timestampSeconds}.${deliveryId}.${rawBody}`)
      .digest("hex")}`
  },
  ...overrides
})

describe("FeexPay webhooks", () => {
  it.effect("accepts a genuine signature", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const rawBody = yield* fixtures.text("webhook.json")
      const { result } = yield* withMock([], (connector) =>
        connector.verifyWebhook(signedWebhook(rawBody, Math.floor(now / 1000)))
      )
      expect(result).toBeUndefined()
    })
  )

  it.effect("accepts any one of several v1 values", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const rawBody = yield* fixtures.text("webhook.json")
      const seconds = Math.floor(now / 1000)
      const valid = createHmac("sha256", config.webhookSecret)
        .update(`${seconds}.${deliveryId}.${rawBody}`)
        .digest("hex")
      const { result } = yield* withMock([], (connector) =>
        connector.verifyWebhook({
          rawBody,
          headers: {
            [feexpayTimestampHeader]: String(seconds),
            [feexpayDeliveryHeader]: deliveryId,
            [feexpaySignatureHeader]: `v1=deadbeef,v1=${valid}`
          }
        })
      )
      expect(result).toBeUndefined()
    })
  )

  it.effect("rejects a tampered body", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const rawBody = yield* fixtures.text("webhook.json")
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
      const rawBody = yield* fixtures.text("webhook.json")
      const seconds = Math.floor(now / 1000)
      const wrong = createHmac("sha256", "fxp_whsec_other").update(`${seconds}.${deliveryId}.${rawBody}`).digest("hex")
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(
          connector.verifyWebhook({
            rawBody,
            headers: {
              [feexpayTimestampHeader]: String(seconds),
              [feexpayDeliveryHeader]: deliveryId,
              [feexpaySignatureHeader]: `v1=${wrong}`
            }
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
      const rawBody = yield* fixtures.text("webhook.json")
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(connector.verifyWebhook(signedWebhook(rawBody, Math.floor(now / 1000) - 400)))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )

  it.effect("rejects a request with no signature header", () =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook.json")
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
      const rawBody = yield* fixtures.text("webhook.json")
      const pending = yield* fixtures.text("status-pending.json")
      const { result } = yield* withMock([statusRoute([{ body: pending }])], (connector) =>
        connector.parseWebhook(signedWebhook(rawBody, Math.floor(now / 1000)))
      )
      expect(result._tag).toBe("payment")
      if (result._tag === "payment") {
        expect(result.eventId).toBe(deliveryId)
        expect(result.reference).toBe(connectorReference("fxp_ref_1"))
        expect(result.status._tag).toBe("pending")
      }
    })
  )

  it.effect("refuses to parse an unsigned body", () =>
    Effect.gen(function*() {
      const rawBody = yield* fixtures.text("webhook.json")
      const { result } = yield* withMock([], (connector) =>
        Effect.flip(connector.parseWebhook({ rawBody, headers: {} }))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )
})

const historyUrl = `${baseUrl}/api/transactions/history`

interface HistoryFixtureRow {
  readonly reference: string
  readonly type: string
  readonly status: string
  readonly amount: number
  readonly date: string
  readonly reseau: string
}

const historyBody = (rows: ReadonlyArray<HistoryFixtureRow>, total?: number): string =>
  JSON.stringify({ success: true, total: total ?? rows.length, data: rows })

const historyRow = (
  reference: string,
  type: string,
  status: string,
  amount: number,
  date = "2026-11-27T09:00:00.000Z"
): HistoryFixtureRow => ({ reference, type, status, amount, date, reseau: "MTN" })

const historyRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: historyUrl,
  responses
})

const historyRequest = (request: RecordedRequest): { start_date: string; end_date: string; shop: string; type: string } =>
  bodyOf(
    request,
    Schema.Struct({
      start_date: Schema.String,
      end_date: Schema.String,
      shop: Schema.String,
      type: Schema.String
    })
  )

describe("FeexPay history", () => {
  it.effect("splits a range longer than 31 days into windows", () =>
    Effect.gen(function*() {
      const { result, received, pending } = yield* withMock(
        [
          historyRoute([
            { body: historyBody([]) },
            { body: historyBody([]) }
          ])
        ],
        (connector) => {
          if (connector.listTransactions === undefined) {
            return Effect.die(new Error("FeexPay must publish its history"))
          }
          return connector.listTransactions({ from: "2026-10-01", to: "2026-11-09" })
        }
      )
      expect(result).toEqual([])
      expect(received.map((request) => historyRequest(request))).toEqual([
        { start_date: "2026-10-01", end_date: "2026-10-31", shop: config.shopId, type: "ALL" },
        { start_date: "2026-11-01", end_date: "2026-11-09", shop: config.shopId, type: "ALL" }
      ])
      expect(received[0]?.headers["authorization"]).toBe(`Bearer ${config.apiKey}`)
      expectDrained(pending)
    })
  )

  it.effect("halves a window whose total is past the 500 row cap", () =>
    Effect.gen(function*() {
      const first = Array.from({ length: 500 }, (_, index) => historyRow(`r${index + 1}`, "PAYIN", "SUCCESSFUL", 100))
      const second = Array.from({ length: 500 }, (_, index) =>
        historyRow(`r${index + 1}`, "PAYIN", "SUCCESSFUL", 200)
      )
      const third = [
        historyRow("r501", "PAYIN", "SUCCESSFUL", 100),
        historyRow("r502", "PAYIN", "PENDING", 100),
        historyRow("r503", "PAYOUT", "SUCCESSFUL", 400)
      ]
      const { result, received } = yield* withMock(
        [
          historyRoute([
            { body: historyBody(first, 620) },
            { body: historyBody(second, 500) },
            { body: historyBody(third, 3) }
          ])
        ],
        (connector) => {
          if (connector.listTransactions === undefined) {
            return Effect.die(new Error("FeexPay must publish its history"))
          }
          return connector.listTransactions({ from: "2026-11-01", to: "2026-11-02" })
        }
      )
      expect(received.map((request) => historyRequest(request))).toEqual([
        { start_date: "2026-11-01", end_date: "2026-11-02", shop: config.shopId, type: "ALL" },
        { start_date: "2026-11-01", end_date: "2026-11-01", shop: config.shopId, type: "ALL" },
        { start_date: "2026-11-02", end_date: "2026-11-02", shop: config.shopId, type: "ALL" }
      ])
      expect(result).toHaveLength(503)
      expect(result[500]?.reference).toBe("r501")
      expect(result[502]?.kind).toBe("payout")
    })
  )

  it.effect("maps a payin, a payout and a refund", () =>
    Effect.gen(function*() {
      const body = historyBody([
        historyRow("fxp_in_1", "PAYIN", "SUCCESSFUL", 1500),
        historyRow("fxp_out_1", "PAYOUT", "PENDING", 5000),
        historyRow("fxp_back_1", "REFUND", "FAILED", 700)
      ])
      const { result } = yield* withMock([historyRoute([{ body }])], (connector) => {
        if (connector.listTransactions === undefined) {
          return Effect.die(new Error("FeexPay must publish its history"))
        }
        return connector.listTransactions({ from: "2026-11-27", to: "2026-11-27" })
      })
      expect(result).toEqual([
        {
          reference: "fxp_in_1",
          kind: "payin",
          status: "succeeded",
          amountMinor: 1500n,
          occurredAt: Schema.decodeSync(Timestamp)("2026-11-27T09:00:00.000Z")
        },
        {
          reference: "fxp_out_1",
          kind: "payout",
          status: "pending",
          amountMinor: 5000n,
          occurredAt: Schema.decodeSync(Timestamp)("2026-11-27T09:00:00.000Z")
        },
        {
          reference: "fxp_back_1",
          kind: "refund",
          status: "failed",
          amountMinor: 700n,
          occurredAt: Schema.decodeSync(Timestamp)("2026-11-27T09:00:00.000Z")
        }
      ])
    })
  )

  it.effect("skips a row it cannot read", () =>
    Effect.gen(function*() {
      const body = historyBody([historyRow("fxp_odd_1", "TRANSFER", "SUCCESSFUL", 100)])
      const { result } = yield* withMock([historyRoute([{ body }])], (connector) => {
        if (connector.listTransactions === undefined) {
          return Effect.die(new Error("FeexPay must publish its history"))
        }
        return connector.listTransactions({ from: "2026-11-27", to: "2026-11-27" })
      })
      expect(result).toEqual([])
    })
  )
})
