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
import type { Money } from "@zepay/domain"
import type { ConnectorShape } from "../src/Connector.ts"
import { connectorReference, countryCode } from "../src/protocol.ts"
import type { AuthorizeRequest, RefundRequest } from "../src/protocol.ts"
import { makePayplusConnector } from "../src/payplus/index.ts"
import type { PayplusConfig } from "../src/payplus/index.ts"
import { makeMockHttpClient } from "../src/testkit/http.ts"
import type { MockResponse, MockRoute, RecordedRequest } from "../src/testkit/http.ts"
import { makeNodeFixtureLoader } from "../src/testkit/node.ts"

const config: PayplusConfig = {
  apiKey: "payplus_key_not_real",
  token: "payplus_token_not_real"
}

const fixtures = makeNodeFixtureLoader(fileURLToPath(new URL("./fixtures/payplus/", import.meta.url)))

const paymentId = Schema.decodeSync(PaymentId)("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const refundId = Schema.decodeSync(RefundId)("ref_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const connectorAccountId = Schema.decodeSync(ConnectorAccountId)("ca_01ARZ3NDEKTSV4RRFFQ69G5FAV")

const baseUrl = "https://app.payplus.africa"
const createUrl = `${baseUrl}/pay/v01/redirect/checkout-invoice/create`
const confirmPath = /\/pay\/v01\/redirect\/checkout-invoice\/confirm\/\?invoiceToken=[^&]+$/

const xof = (amount: bigint): Money => makeMoney(amount, "XOF")
const ngn = (amount: bigint): Money => makeMoney(amount, "NGN")

const mobile = (overrides: Partial<AuthorizeRequest> = {}): AuthorizeRequest => ({
  paymentId,
  connectorAccountId,
  amount: xof(1500n),
  captureMode: "automatic",
  paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "+229 97 00 00 00" },
  idempotencyKey: "attempt-1",
  metadata: { merchant_name: "Ada Store" },
  description: "Order 1042",
  country: countryCode("BJ"),
  returnUrl: "https://shop.example/return",
  ...overrides
})

const refundRequest = (): RefundRequest => ({
  paymentId,
  refundId,
  reference: connectorReference("pp_token_1"),
  amount: xof(500n),
  idempotencyKey: "refund-attempt-1"
})

const withoutReturnUrl = (): AuthorizeRequest => {
  const { returnUrl: _returnUrl, ...rest } = mobile()
  return rest
}

const OutgoingCreate = Schema.Struct({
  commande: Schema.Struct({
    invoice: Schema.Struct({
      items: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          description: Schema.String,
          quantity: Schema.Number,
          unit_price: Schema.Number,
          total_price: Schema.Number
        })
      ),
      total_amount: Schema.Number,
      devise: Schema.String,
      description: Schema.String
    }),
    store: Schema.Struct({ name: Schema.String }),
    actions: Schema.Struct({
      cancel_url: Schema.String,
      return_url: Schema.String,
      callback_url: Schema.String
    }),
    custom_data: Schema.Struct({ payment_id: Schema.String })
  })
})

type OutgoingCreate = typeof OutgoingCreate.Type

const bodyOf = (request: RecordedRequest): OutgoingCreate =>
  Schema.decodeSync(Schema.fromJsonString(OutgoingCreate))(request.body)

const requestAt = (received: ReadonlyArray<RecordedRequest>, index: number): RecordedRequest => {
  const request = received[index]
  if (request === undefined) {
    throw new Error(`expected a recorded request at index ${index}, saw ${received.length}`)
  }
  return request
}

const withMock = <A, E>(
  routes: ReadonlyArray<MockRoute>,
  use: (connector: ConnectorShape) => Effect.Effect<A, E, HttpClient.HttpClient>
): Effect.Effect<{ result: A; received: ReadonlyArray<RecordedRequest> }, E> =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient(routes)
    const connector = makePayplusConnector(config)
    const result = yield* use(connector).pipe(Effect.provide(mock.layer))
    const received = yield* mock.received
    return { result, received }
  })

const createRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: createUrl,
  responses
})

const confirmRoute = (responses: ReadonlyArray<MockResponse>): MockRoute => ({
  method: "POST",
  url: confirmPath,
  responses
})

describe("PayPlus Africa capabilities", () => {
  it("declares mobile money, cards and wallet redirect on XOF with an unsigned callback", () => {
    const connector = makePayplusConnector(config)
    expect(connector.capabilities.connector).toBe("payplus")
    expect(connector.capabilities.methods).toEqual(["mobile_money", "card", "wallet_redirect"])
    expect(connector.capabilities.currencies).toEqual(["XOF"])
    expect(connector.capabilities.countries).toEqual(["BJ", "TG", "BF", "CI"])
    expect(connector.capabilities.webhook).toBe("none")
    expect(connector.capabilities.captureModes).toEqual(["automatic"])
    expect(connector.capabilities.partialRefund).toBe(false)
    expect(connector.capabilities.voidAuthorization).toBe(false)
    expect(connector.capabilities.sync).toBe(true)
  })
})

describe("PayPlus Africa authorize", () => {
  it.effect("creates a hosted invoice and sends the shopper to its page", () =>
    Effect.gen(function*() {
      const answer = yield* fixtures.text("create-success.json")
      const { result, received } = yield* withMock([createRoute([{ body: answer }])], (connector) =>
        connector.authorize(mobile())
      )

      expect(result._tag).toBe("requires_action")
      if (result._tag === "requires_action") {
        expect(result.reference).toBe(connectorReference("pp_token_1"))
        expect(result.amount).toEqual(xof(1500n))
        expect(result.nextAction).toEqual({
          _tag: "redirect_to_url",
          url: "https://app.payplus.africa/pay/pp_token_1",
          returnUrl: "https://shop.example/return"
        })
      }

      const create = requestAt(received, 0)
      expect(create.method).toBe("POST")
      expect(create.url).toBe(createUrl)
      expect(create.headers["apikey"]).toBe(config.apiKey)
      expect(create.headers["authorization"]).toBe(`Bearer ${config.token}`)
      const body = bodyOf(create)
      expect(body.commande.invoice.items).toEqual([
        {
          name: "Order 1042",
          description: "Order 1042",
          quantity: 1,
          unit_price: 1500,
          total_price: 1500
        }
      ])
      expect(body.commande.invoice.total_amount).toBe(1500)
      expect(body.commande.invoice.devise).toBe("xof")
      expect(body.commande.invoice.description).toBe("Order 1042")
      expect(body.commande.store.name).toBe("Ada Store")
      expect(body.commande.actions).toEqual({
        cancel_url: "https://shop.example/return",
        return_url: "https://shop.example/return",
        callback_url: `https://zepay.zecreator.com/webhooks/payplus/${connectorAccountId}`
      })
      expect(body.commande.custom_data).toEqual({ payment_id: String(paymentId) })
    })
  )

  it.effect("refuses a payment with no return URL", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(connector.authorize(withoutReturnUrl()))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("returnUrl")
      }
      expect(received).toEqual([])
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

  it.effect("refuses a create answer whose response code is not 00", () =>
    Effect.gen(function*() {
      const body = JSON.stringify({ response_code: "01", description: "Store is not verified" })
      const { result } = yield* withMock([createRoute([{ body }])], (connector) =>
        Effect.flip(connector.authorize(mobile()))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("response_code")
      }
    })
  )

  it.effect("maps a wrong key to ConnectorAuthFailed", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock(
        [createRoute([{ status: 401, body: JSON.stringify({ message: "Unauthorized" }) }])],
        (connector) => Effect.flip(connector.authorize(mobile()))
      )
      expect(result._tag).toBe("ConnectorAuthFailed")
    })
  )
})

describe("PayPlus Africa sync", () => {
  it.effect.each([
    ["confirm-completed.json", "captured", undefined],
    ["confirm-pending.json", "pending", undefined],
    ["confirm-notcompleted.json", "declined", "generic_decline"]
  ] as const)("maps %s to %s", (row) =>
    Effect.gen(function*() {
      const [fixture, tag, declineCode] = row
      const body = yield* fixtures.text(fixture)
      const { result, received } = yield* withMock([confirmRoute([{ body }])], (connector) =>
        connector.sync({ reference: connectorReference("pp_token_1") })
      )
      expect(result.status._tag).toBe(tag)
      if (result.status._tag === "captured") {
        expect(result.status.amount).toEqual(xof(1500n))
      }
      if (result.status._tag === "declined" && declineCode !== undefined) {
        expect(result.status.declineCode).toBe(declineCode)
      }
      expect(requestAt(received, 0).url).toBe(
        `${baseUrl}/pay/v01/redirect/checkout-invoice/confirm/?invoiceToken=pp_token_1`
      )
    })
  )

  it.effect("maps a confirm answer whose response code is not 00 to ConnectorUnexpectedResponse", () =>
    Effect.gen(function*() {
      const body = JSON.stringify({ response_code: "01", description: "Technical error" })
      const { result } = yield* withMock([confirmRoute([{ body }])], (connector) =>
        Effect.flip(connector.sync({ reference: connectorReference("pp_token_1") }))
      )
      expect(result._tag).toBe("ConnectorUnexpectedResponse")
    })
  )

  it.effect("maps an unknown description to ConnectorUnexpectedResponse", () =>
    Effect.gen(function*() {
      const body = JSON.stringify({ response_code: "00", description: "refunded" })
      const { result } = yield* withMock([confirmRoute([{ body }])], (connector) =>
        Effect.flip(connector.sync({ reference: connectorReference("pp_token_1") }))
      )
      expect(result._tag).toBe("ConnectorUnexpectedResponse")
    })
  )
})

describe("PayPlus Africa refusals", () => {
  it.effect("refuses a refund because PayPlus has no public refund API", () =>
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
            reference: connectorReference("pp_token_1"),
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
        Effect.flip(connector.void({ paymentId, reference: connectorReference("pp_token_1"), idempotencyKey: "void-1" }))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      expect(received).toEqual([])
    })
  )
})

describe("PayPlus Africa webhooks", () => {
  it.effect("accepts a callback with no signature", () =>
    Effect.gen(function*() {
      const { result } = yield* withMock([], (connector) =>
        connector.verifyWebhook({ rawBody: "{}", headers: {} })
      )
      expect(result).toBeUndefined()
    })
  )

  it.effect("reads a JSON token and confirms the status with the API", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const confirmBody = yield* fixtures.text("confirm-completed.json")
      const { result } = yield* withMock([confirmRoute([{ body: confirmBody }])], (connector) =>
        connector.parseWebhook({ rawBody: JSON.stringify({ token: "pp_token_1" }), headers: {} })
      )
      expect(result._tag).toBe("payment")
      if (result._tag === "payment") {
        expect(result.eventId).toBe("pp_token_1:completed")
        expect(result.reference).toBe(connectorReference("pp_token_1"))
        expect(result.status._tag).toBe("captured")
        if (result.status._tag === "captured") {
          expect(result.status.amount).toEqual(xof(1500n))
        }
      }
    })
  )

  it.effect("reads an invoiceToken from a form-encoded callback", () =>
    Effect.gen(function*() {
      const now = 1_764_504_000_000
      yield* TestClock.setTime(now)
      const confirmBody = yield* fixtures.text("confirm-pending.json")
      const { result, received } = yield* withMock([confirmRoute([{ body: confirmBody }])], (connector) =>
        connector.parseWebhook({ rawBody: "invoiceToken=pp_token_1&status=pending", headers: {} })
      )
      expect(result._tag).toBe("payment")
      if (result._tag === "payment") {
        expect(result.reference).toBe(connectorReference("pp_token_1"))
        expect(result.status._tag).toBe("pending")
      }
      expect(requestAt(received, 0).url).toContain("invoiceToken=pp_token_1")
    })
  )

  it.effect("refuses a callback without a token", () =>
    Effect.gen(function*() {
      const { result, received } = yield* withMock([], (connector) =>
        Effect.flip(connector.parseWebhook({ rawBody: JSON.stringify({ status: "completed" }), headers: {} }))
      )
      expect(result._tag).toBe("ConnectorInvalidRequest")
      if (result._tag === "ConnectorInvalidRequest") {
        expect(result.field).toBe("token")
      }
      expect(received).toEqual([])
    })
  )
})
