import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { CurrencyCode, makeMoney } from "@zepay/domain"
import { checkoutConfig, checkoutDefinition, makeCheckoutConnector } from "../../src/checkout/index.ts"
import { connectorReference } from "../../src/protocol.ts"
import type {
  AuthorizeRequest,
  CaptureRequest,
  RefundRequest,
  SyncRefundRequest,
  SyncRequest,
  VoidRequest
} from "../../src/protocol.ts"
import {
  apiBase,
  connectorAccountId,
  fixtures,
  header,
  paymentId,
  refundId,
  run,
  slowHttp,
  testConfig,
  token
} from "./support.ts"

const authorizeRequest = (overrides: Partial<AuthorizeRequest> = {}): AuthorizeRequest => ({
  paymentId,
  connectorAccountId,
  amount: makeMoney(5000n, "NGN"),
  captureMode: "automatic",
  paymentMethod: { _tag: "card", token },
  idempotencyKey: "attempt-1",
  metadata: { order: "order_fake_1" },
  ...overrides
})

const captureRequest = (amount: bigint): CaptureRequest => ({
  paymentId,
  reference: connectorReference("pay_fake_authorized"),
  amount: makeMoney(amount, "NGN"),
  idempotencyKey: "attempt-2"
})

const voidRequest: VoidRequest = {
  paymentId,
  reference: connectorReference("pay_fake_authorized"),
  idempotencyKey: "attempt-3"
}

const refundRequest: RefundRequest = {
  paymentId,
  refundId,
  reference: connectorReference("pay_fake_eur"),
  amount: makeMoney(40_000n, "EUR"),
  idempotencyKey: "attempt-4"
}

const syncRequest: SyncRequest = { reference: connectorReference("pay_fake_authorized") }

const syncRefundRequest: SyncRefundRequest = {
  refundId,
  reference: connectorReference("pay_fake_eur"),
  refundReference: "act_fake_refund"
}

const AuthorizeBody = Schema.Struct({
  source: Schema.Struct({ type: Schema.String, token: Schema.String }),
  amount: Schema.Int,
  currency: CurrencyCode,
  reference: Schema.String,
  capture: Schema.Boolean,
  metadata: Schema.Record(Schema.String, Schema.String),
  description: Schema.optionalKey(Schema.String)
})

const authorizeBody = (body: string) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(AuthorizeBody))(body)

it.effect("authorizes a card over the payments endpoint with idempotency", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("authorize-authorized.json")
    const { result, received } = yield* run(
      [{ method: "POST", url: `${apiBase}/payments`, responses: [{ status: 201, body: fixture }] }],
      (connector) => connector.authorize(authorizeRequest({ description: "Order 1" }))
    )

    expect(result).toEqual({
      _tag: "authorized",
      reference: connectorReference("pay_fake_authorized"),
      amount: makeMoney(5000n, "NGN"),
      rawStatus: "Authorized"
    })

    const sent = received[0]
    expect(sent?.method).toBe("POST")
    expect(sent?.url).toBe(`${apiBase}/payments`)
    expect(header(sent, "authorization")).toBe("Bearer sk_test_fake")
    expect(header(sent, "cko-idempotency-key")).toBe("attempt-1")
    expect(header(sent, "content-type")).toContain("application/json")
    expect(authorizeBody(sent?.body ?? "")).toEqual({
      source: { type: "token", token: "tok_01ARZ3NDEKTSV4RRFFQ69G5FAV" },
      amount: 5000,
      currency: "NGN",
      reference: "pay_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      capture: true,
      metadata: { order: "order_fake_1" },
      description: "Order 1"
    })
  })
)

it.effect("asks for a manual capture when the payment is authorized only", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("authorize-authorized.json")
    const { received } = yield* run(
      [{ method: "POST", url: `${apiBase}/payments`, responses: [{ status: 201, body: fixture }] }],
      (connector) => connector.authorize(authorizeRequest({ captureMode: "manual" }))
    )
    expect(authorizeBody(received[0]?.body ?? "").capture).toBe(false)
  })
)

it.effect("maps a declined authorization to the domain code and keeps the raw code", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("authorize-declined.json")
    const error = yield* run(
      [{ method: "POST", url: `${apiBase}/payments`, responses: [{ status: 201, body: fixture }] }],
      (connector) => connector.authorize(authorizeRequest())
    ).pipe(Effect.flip)

    expect(error._tag).toBe("ConnectorDeclined")
    if (error._tag === "ConnectorDeclined") {
      expect(error.declineCode).toBe("insufficient_funds")
      expect(error.rawCode).toBe("20051")
      expect(error.rawMessage).toBe("Insufficient funds")
    }
  })
)

it.effect("falls back to generic_decline for an unpublished response code", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("authorize-unmapped-decline.json")
    const error = yield* run(
      [{ method: "POST", url: `${apiBase}/payments`, responses: [{ status: 201, body: fixture }] }],
      (connector) => connector.authorize(authorizeRequest())
    ).pipe(Effect.flip)

    expect(error._tag).toBe("ConnectorDeclined")
    if (error._tag === "ConnectorDeclined") {
      expect(error.declineCode).toBe("generic_decline")
      expect(error.rawCode).toBe("99999")
    }
  })
)

it.effect("turns a redirect pending payment into requires_action", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("authorize-pending.json")
    const { result } = yield* run(
      [{ method: "POST", url: `${apiBase}/payments`, responses: [{ status: 202, body: fixture }] }],
      (connector) => connector.authorize(authorizeRequest({ returnUrl: "https://merchant.test/return" }))
    )

    expect(result).toEqual({
      _tag: "requires_action",
      reference: connectorReference("pay_fake_pending"),
      amount: makeMoney(5000n, "NGN"),
      nextAction: {
        _tag: "redirect_to_url",
        url: "https://api.sandbox.checkout.com/3ds/pay_fake_pending",
        returnUrl: "https://merchant.test/return"
      },
      rawStatus: "Pending"
    })
  })
)

it.effect("reports a pending payment with no redirect as pending, not as an action", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("authorize-pending-no-redirect.json")
    const { result } = yield* run(
      [{ method: "POST", url: `${apiBase}/payments`, responses: [{ status: 202, body: fixture }] }],
      (connector) => connector.authorize(authorizeRequest())
    )
    expect(result).toEqual({
      _tag: "authorized",
      reference: connectorReference("pay_fake_pending"),
      amount: makeMoney(5000n, "NGN"),
      rawStatus: "Pending",
      pending: true
    })
  })
)

it.effect("reports a captured payment as captured without a capture call", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("authorize-captured.json")
    const { result } = yield* run(
      [{ method: "POST", url: `${apiBase}/payments`, responses: [{ status: 201, body: fixture }] }],
      (connector) => connector.authorize(authorizeRequest())
    )
    expect(result).toEqual({
      _tag: "authorized",
      reference: connectorReference("pay_fake_captured"),
      amount: makeMoney(5000n, "NGN"),
      rawStatus: "Captured",
      captured: true
    })
  })
)

it.effect("refuses a payment method the adapter does not declare", () =>
  Effect.gen(function*() {
    const error = yield* run([], (connector) =>
      connector.authorize(
        authorizeRequest({ paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "+22900000000" } })
      )
    ).pipe(Effect.flip)
    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("paymentMethod")
    }
  })
)

it.effect("maps a 401 to ConnectorAuthFailed", () =>
  Effect.gen(function*() {
    const error = yield* run(
      [{ method: "POST", url: `${apiBase}/payments`, responses: [{ status: 401, body: "{}" }] }],
      (connector) => connector.authorize(authorizeRequest())
    ).pipe(Effect.flip)
    expect(error._tag).toBe("ConnectorAuthFailed")
  })
)

it.effect("maps a 503 to ConnectorUnavailable with the provider status", () =>
  Effect.gen(function*() {
    const error = yield* run(
      [{ method: "POST", url: `${apiBase}/payments`, responses: [{ status: 503, body: "{}" }] }],
      (connector) => connector.authorize(authorizeRequest())
    ).pipe(Effect.flip)
    expect(error._tag).toBe("ConnectorUnavailable")
    if (error._tag === "ConnectorUnavailable") {
      expect(error.status).toBe(503)
    }
  })
)

it.effect("reads Retry-After on a 429", () =>
  Effect.gen(function*() {
    const error = yield* run(
      [
        {
          method: "POST",
          url: `${apiBase}/payments`,
          responses: [{ status: 429, headers: { "Retry-After": "2" }, body: "{}" }]
        }
      ],
      (connector) => connector.authorize(authorizeRequest())
    ).pipe(Effect.flip)
    expect(error._tag).toBe("ConnectorRateLimited")
    if (error._tag === "ConnectorRateLimited") {
      expect(error.retryAfterMs).toBe(2000)
    }
  })
)

it.effect("backs off a second when a 429 carries no Retry-After", () =>
  Effect.gen(function*() {
    const error = yield* run(
      [{ method: "POST", url: `${apiBase}/payments`, responses: [{ status: 429, body: "{}" }] }],
      (connector) => connector.authorize(authorizeRequest())
    ).pipe(Effect.flip)
    expect(error._tag).toBe("ConnectorRateLimited")
    if (error._tag === "ConnectorRateLimited") {
      expect(error.retryAfterMs).toBe(1000)
    }
  })
)

it.effect("maps a request the provider rejects to ConnectorInvalidRequest", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("api-error-invalid.json")
    const error = yield* run(
      [{ method: "POST", url: `${apiBase}/payments`, responses: [{ status: 422, body: fixture }] }],
      (connector) => connector.authorize(authorizeRequest())
    ).pipe(Effect.flip)
    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("amount_required")
    }
  })
)

it.live("times out when the provider does not answer", () =>
  Effect.gen(function*() {
    const connector = makeCheckoutConnector({ ...testConfig, timeoutMs: 5 })
    const error = yield* connector
      .authorize(authorizeRequest())
      .pipe(Effect.provide(slowHttp(60)), Effect.flip)
    expect(error._tag).toBe("ConnectorTimeout")
  })
)

it.effect("captures the full authorized amount", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("capture-accepted.json")
    const { result, received } = yield* run(
      [
        {
          method: "POST",
          url: `${apiBase}/payments/pay_fake_authorized/captures`,
          responses: [{ status: 202, body: fixture }]
        }
      ],
      (connector) => connector.capture(captureRequest(5000n))
    )

    expect(result).toEqual({
      _tag: "captured",
      reference: connectorReference("pay_fake_authorized"),
      amount: makeMoney(5000n, "NGN"),
      rawStatus: "Accepted"
    })
    expect(received[0]?.method).toBe("POST")
    expect(header(received[0], "cko-idempotency-key")).toBe("attempt-2")
    expect(received[0]?.body).toBe('{"amount":5000,"reference":"pay_01ARZ3NDEKTSV4RRFFQ69G5FAV"}')
  })
)

it.effect("captures part of the authorized amount without rounding", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("capture-accepted.json")
    const { result } = yield* run(
      [
        {
          method: "POST",
          url: `${apiBase}/payments/pay_fake_authorized/captures`,
          responses: [{ status: 202, body: fixture }]
        }
      ],
      (connector) => connector.capture(captureRequest(2000n))
    )
    expect(result._tag).toBe("captured")
    if (result._tag === "captured") {
      expect(result.amount).toEqual(makeMoney(2000n, "NGN"))
    }
  })
)

it.effect("voids an authorization", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("void-accepted.json")
    const { result, received } = yield* run(
      [
        {
          method: "POST",
          url: `${apiBase}/payments/pay_fake_authorized/voids`,
          responses: [{ status: 202, body: fixture }]
        }
      ],
      (connector) => connector.void(voidRequest)
    )

    expect(result).toEqual({
      _tag: "voided",
      reference: connectorReference("pay_fake_authorized"),
      rawStatus: "Accepted"
    })
    expect(received[0]?.url).toBe(`${apiBase}/payments/pay_fake_authorized/voids`)
    expect(header(received[0], "cko-idempotency-key")).toBe("attempt-3")
  })
)

it.effect("refunds a payment and returns the provider action as the refund reference", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("refund-accepted.json")
    const { result, received } = yield* run(
      [
        {
          method: "POST",
          url: `${apiBase}/payments/pay_fake_eur/refunds`,
          responses: [{ status: 202, body: fixture }]
        }
      ],
      (connector) => connector.refund(refundRequest)
    )

    expect(result).toEqual({
      _tag: "refunded",
      reference: connectorReference("pay_fake_eur"),
      refundReference: connectorReference("act_fake_refund"),
      amount: makeMoney(40_000n, "EUR"),
      rawStatus: "Accepted"
    })
    expect(received[0]?.body).toBe('{"amount":40000,"reference":"pay_01ARZ3NDEKTSV4RRFFQ69G5FAV"}')
  })
)

it.effect("syncs an authorized payment", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("payment-authorized.json")
    const { result } = yield* run(
      [
        {
          method: "GET",
          url: `${apiBase}/payments/pay_fake_authorized`,
          responses: [{ status: 200, body: fixture }]
        }
      ],
      (connector) => connector.sync(syncRequest)
    )
    expect(result).toEqual({
      reference: connectorReference("pay_fake_authorized"),
      status: { _tag: "authorized", amount: makeMoney(5000n, "NGN"), rawStatus: "Authorized" }
    })
  })
)

it.effect("syncs a partially captured payment from balances", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("payment-partially-captured.json")
    const { result } = yield* run(
      [
        {
          method: "GET",
          url: `${apiBase}/payments/pay_fake_authorized`,
          responses: [{ status: 200, body: fixture }]
        }
      ],
      (connector) => connector.sync(syncRequest)
    )
    expect(result.status).toEqual({
      _tag: "partially_captured",
      authorizedAmount: makeMoney(5000n, "NGN"),
      capturedAmount: makeMoney(2000n, "NGN"),
      rawStatus: "Authorized"
    })
  })
)

it.effect("syncs a payment decline with its mapped code", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("payment-declined.json")
    const { result } = yield* run(
      [
        {
          method: "GET",
          url: `${apiBase}/payments/pay_fake_authorized`,
          responses: [{ status: 200, body: fixture }]
        }
      ],
      (connector) => connector.sync(syncRequest)
    )
    expect(result.status).toEqual({
      _tag: "declined",
      declineCode: "expired_card",
      rawCode: "20054",
      rawMessage: "Expired Card"
    })
  })
)

it.effect("syncs a voided payment as canceled", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("payment-voided.json")
    const { result } = yield* run(
      [
        {
          method: "GET",
          url: `${apiBase}/payments/pay_fake_authorized`,
          responses: [{ status: 200, body: fixture }]
        }
      ],
      (connector) => connector.sync(syncRequest)
    )
    expect(result.status).toEqual({ _tag: "canceled", rawStatus: "Voided" })
  })
)

it.effect("refuses to classify an unknown payment status", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("payment-unknown-status.json")
    const error = yield* run(
      [
        {
          method: "GET",
          url: `${apiBase}/payments/pay_fake_authorized`,
          responses: [{ status: 200, body: fixture }]
        }
      ],
      (connector) => connector.sync(syncRequest)
    ).pipe(Effect.flip)
    expect(error._tag).toBe("ConnectorUnexpectedResponse")
  })
)

it.effect("reports a missing payment on sync as an invalid reference", () =>
  Effect.gen(function*() {
    const fixture = yield* fixtures.text("api-error-not-found.json")
    const error = yield* run(
      [
        {
          method: "GET",
          url: `${apiBase}/payments/pay_fake_authorized`,
          responses: [{ status: 404, body: fixture }]
        }
      ],
      (connector) => connector.sync(syncRequest)
    ).pipe(Effect.flip)
    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("payment_not_found")
    }
  })
)

it.effect("syncs a refund to succeeded with the action amount and payment currency", () =>
  Effect.gen(function*() {
    const actions = yield* fixtures.text("payment-actions-refund-succeeded.json")
    const payment = yield* fixtures.text("payment-eur.json")
    const { result } = yield* run(
      [
        {
          method: "GET",
          url: `${apiBase}/payments/pay_fake_eur/actions`,
          responses: [{ status: 200, body: actions }]
        },
        {
          method: "GET",
          url: `${apiBase}/payments/pay_fake_eur`,
          responses: [{ status: 200, body: payment }]
        }
      ],
      (connector) => connector.syncRefund(syncRefundRequest)
    )
    expect(result).toEqual({
      _tag: "succeeded",
      amount: makeMoney(40_000n, "EUR"),
      rawStatus: "Approved"
    })
  })
)

it.effect("syncs a refund that the provider has not decided to pending", () =>
  Effect.gen(function*() {
    const actions = yield* fixtures.text("payment-actions-refund-pending.json")
    const { result } = yield* run(
      [
        {
          method: "GET",
          url: `${apiBase}/payments/pay_fake_eur/actions`,
          responses: [{ status: 200, body: actions }]
        }
      ],
      (connector) => connector.syncRefund(syncRefundRequest)
    )
    expect(result).toEqual({ _tag: "pending", rawStatus: "Pending" })
  })
)

it.effect("syncs a declined refund to failed with the provider decline", () =>
  Effect.gen(function*() {
    const actions = yield* fixtures.text("payment-actions-refund-failed.json")
    const { result } = yield* run(
      [
        {
          method: "GET",
          url: `${apiBase}/payments/pay_fake_eur/actions`,
          responses: [{ status: 200, body: actions }]
        }
      ],
      (connector) => connector.syncRefund(syncRefundRequest)
    )
    expect(result._tag).toBe("failed")
    if (result._tag === "failed") {
      expect(result.rawStatus).toBe("Expired Card")
      expect(result.error._tag).toBe("ConnectorDeclined")
      if (result.error._tag === "ConnectorDeclined") {
        expect(result.error.declineCode).toBe("expired_card")
        expect(result.error.rawCode).toBe("20054")
        expect(result.error.rawMessage).toBe("Expired Card")
      }
    }
  })
)

it.effect("rejects an unknown refund reference", () =>
  Effect.gen(function*() {
    const actions = yield* fixtures.text("payment-actions-empty.json")
    const error = yield* run(
      [
        {
          method: "GET",
          url: `${apiBase}/payments/pay_fake_eur/actions`,
          responses: [{ status: 200, body: actions }]
        }
      ],
      (connector) => connector.syncRefund(syncRefundRequest)
    ).pipe(Effect.flip)
    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("refundReference")
    }
  })
)

const keys = { secretKey: "sk_sbox_fake", webhookSecret: "whsec_test_fake" }

it("calls the merchant's own host, whatever part of it was pasted", () => {
  for (const clientId of [
    "cli_vkuhvk4vjn2edkps7dfsq6emqm",
    " vkuhvk4v ",
    "https://vkuhvk4v.api.sandbox.checkout.com",
    "vkuhvk4v.api.checkout.com/"
  ]) {
    expect(checkoutConfig({ ...keys, clientId }).baseUrl).toBe("https://vkuhvk4v.api.sandbox.checkout.com")
    expect(checkoutConfig({ ...keys, secretKey: "sk_fake", clientId }).baseUrl).toBe("https://vkuhvk4v.api.checkout.com")
  }
})

it("keeps the shared host for an account saved without a client ID", () => {
  expect(checkoutConfig(keys).baseUrl).toBe(apiBase)
  expect(checkoutConfig({ ...keys, clientId: "" }).baseUrl).toBe(apiBase)
})

it.effect("refuses a client ID that could send the keys to another host", () =>
  Effect.gen(function*() {
    for (const clientId of ["evil.example/", "https://evil.example", "vkuhvk4v.api.checkout.com.evil.example", "cli_short"]) {
      const failure = yield* Effect.flip(checkoutDefinition.make({ ...keys, clientId }))
      expect(failure.issues[0]?.path).toEqual(["clientId"])
    }
    yield* checkoutDefinition.make(keys)
  }))
