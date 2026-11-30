import { createHmac } from "node:crypto"
import { fileURLToPath } from "node:url"
import { it, expect } from "@effect/vitest"
import { Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"
import { HttpClient } from "effect/http"
import { makeMoney } from "@zepay/domain"
import type { ConnectorDeclined, ConnectorError } from "@zepay/domain"
import { connectorReference } from "../src/protocol.ts"
import { countryCode } from "../src/protocol.ts"
import type { AuthorizeRequest, WebhookRequest } from "../src/protocol.ts"
import { flutterwaveDeclineTable, makeFlutterwaveConnector } from "../src/flutterwave/index.ts"
import type { FlutterwaveConfig } from "../src/flutterwave/index.ts"
import { makeMockHttpClient } from "../src/testkit/http.ts"
import { makeNodeFixtureLoader } from "../src/testkit/node.ts"
import { authorizeRequest, ngn, paymentId, refundId } from "./support.ts"

const fixtures = makeNodeFixtureLoader(fileURLToPath(new URL("./fixtures/flutterwave", import.meta.url)))

const config = (overrides: Partial<FlutterwaveConfig> = {}): FlutterwaveConfig => ({
  secretKey: "flw_test_secret_key",
  webhookSecretHash: "flw_test_webhook_hash",
  merchantCountry: countryCode("NG"),
  ...overrides
})

const cardRequest = (overrides: Partial<AuthorizeRequest> = {}): AuthorizeRequest =>
  authorizeRequest({
    amount: ngn(250_000n),
    metadata: { email: "ada.lovelace@example.com" },
    ...overrides
  })

const secretHash = "flw_test_webhook_hash"

const signatureOf = (body: string): string => createHmac("sha256", secretHash).update(body).digest("base64")

const webhookRequest = (body: string, headers: Readonly<Record<string, string>>): WebhookRequest => ({
  rawBody: body,
  headers
})

const declineBody = (processorResponse: string): string =>
  `{"status":"success","message":"Charge failed","data":{"id":2055476,"tx_ref":"attempt-1","flw_ref":"FLW-MOCK-decline","amount":2500,"currency":"NGN","status":"failed","processor_response":${JSON.stringify(processorResponse)},"payment_type":"card"}}`

const declaration = (error: ConnectorError): ConnectorDeclined | null =>
  error._tag === "ConnectorDeclined" ? error : null

it.effect("charges a card through the tokenized charge endpoint and reports it captured", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("tokenized-charge-successful.json")
    const mock = yield* makeMockHttpClient([
      { method: "POST", url: "https://api.flutterwave.com/v3/tokenized-charges", responses: [{ body }] }
    ])
    const connector = makeFlutterwaveConnector(config())
    const result = yield* connector.authorize(cardRequest()).pipe(Effect.provide(mock.layer))

    expect(result._tag).toBe("authorized")
    if (result._tag === "authorized") {
      expect(result.amount).toEqual(makeMoney(250_000n, "NGN"))
      expect(result.reference).toBe(connectorReference("2055476:FLW-MOCK-a1b2c3d4"))
      expect(result.rawStatus).toBe("successful")
      expect(result.captured).toBe(true)
      expect(result.pending).toBeUndefined()
    }

    const received = yield* mock.received
    expect(received[0]?.method).toBe("POST")
    expect(received[0]?.url).toBe("https://api.flutterwave.com/v3/tokenized-charges")
    expect(received[0]?.headers["authorization"]).toBe("Bearer flw_test_secret_key")
    expect(received[0]?.headers["content-type"]).toBe("application/json")
    expect(received[0]?.body).toContain('"tx_ref":"attempt-1"')
    expect(received[0]?.body).toContain('"amount":"2500"')
    expect(received[0]?.body).toContain('"token":"tok_01ARZ3NDEKTSV4RRFFQ69G5FAV"')
    expect(received[0]?.body).not.toContain("preauthorize")
  })
)

it.effect("reports a preauthorized charge that is still pending as pending", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("tokenized-charge-preauthorized.json")
    const mock = yield* makeMockHttpClient([
      { method: "POST", url: "https://api.flutterwave.com/v3/tokenized-charges", responses: [{ body }] }
    ])
    const connector = makeFlutterwaveConnector(config())
    const result = yield* connector
      .authorize(cardRequest({ captureMode: "manual", idempotencyKey: "attempt-preauth" }))
      .pipe(Effect.provide(mock.layer))

    expect(result._tag).toBe("authorized")
    if (result._tag === "authorized") {
      expect(result.pending).toBe(true)
      expect(result.captured).toBeUndefined()
      expect(result.rawStatus).toBe("pending")
    }
    const received = yield* mock.received
    expect(received[0]?.body).toContain('"preauthorize":true')
  })
)

it.effect("leaves a preauthorized hold for a manual capture", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("tokenized-charge-successful.json")
    const mock = yield* makeMockHttpClient([
      { method: "POST", url: "https://api.flutterwave.com/v3/tokenized-charges", responses: [{ body }] }
    ])
    const connector = makeFlutterwaveConnector(config())
    const result = yield* connector
      .authorize(cardRequest({ captureMode: "manual" }))
      .pipe(Effect.provide(mock.layer))

    expect(result._tag).toBe("authorized")
    if (result._tag === "authorized") {
      expect(result.captured).toBeUndefined()
      expect(result.pending).toBeUndefined()
      expect(result.rawStatus).toBe("successful")
    }
    const received = yield* mock.received
    expect(received[0]?.body).toContain('"preauthorize":true')
  })
)

it.effect("asks for the OTP when Flutterwave leaves a card charge pending", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("tokenized-charge-otp.json")
    const mock = yield* makeMockHttpClient([
      { method: "POST", url: "https://api.flutterwave.com/v3/tokenized-charges", responses: [{ body }] }
    ])
    const connector = makeFlutterwaveConnector(config())
    const result = yield* connector
      .authorize(cardRequest({ idempotencyKey: "attempt-otp" }))
      .pipe(Effect.provide(mock.layer))

    expect(result._tag).toBe("requires_action")
    if (result._tag === "requires_action") {
      expect(result.nextAction._tag).toBe("display_otp")
      if (result.nextAction._tag === "display_otp") {
        expect(result.nextAction.message).toContain("OTP")
      }
    }
  })
)

it.effect("charges KES mobile money through the M-Pesa endpoint and hands back the redirect", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("momo-mpesa-pending.json")
    const mock = yield* makeMockHttpClient([
      {
        method: "POST",
        url: "https://api.flutterwave.com/v3/charges?type=mpesa",
        responses: [{ body }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const result = yield* connector
      .authorize(
        authorizeRequest({
          amount: makeMoney(150_000n, "KES"),
          paymentMethod: { _tag: "mobile_money", provider: "mpesa", phoneNumber: "254709929220" },
          metadata: { email: "ada.lovelace@example.com" },
          idempotencyKey: "attempt-momo"
        })
      )
      .pipe(Effect.provide(mock.layer))

    expect(result._tag).toBe("requires_action")
    if (result._tag === "requires_action") {
      expect(result.nextAction).toEqual({
        _tag: "redirect_to_url",
        url: "https://checkout.flutterwave.com/authorise/1a2b3c"
      })
      expect(result.reference).toBe(connectorReference("1191376:0379962762"))
    }

    const received = yield* mock.received
    expect(received[0]?.url).toBe("https://api.flutterwave.com/v3/charges?type=mpesa")
    expect(received[0]?.body).toContain('"network":"MPESA"')
    expect(received[0]?.body).toContain('"phone_number":"254709929220"')
    expect(received[0]?.body).toContain('"amount":"1500"')
  })
)

it.effect("waits for the wallet owner when Ghana mobile money needs validation", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("momo-ghana-requires-validation.json")
    const mock = yield* makeMockHttpClient([
      {
        method: "POST",
        url: "https://api.flutterwave.com/v3/charges?type=mobile_money_ghana",
        responses: [{ body }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const result = yield* connector
      .authorize(
        authorizeRequest({
          amount: makeMoney(150_000n, "GHS"),
          paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "054709929220" },
          metadata: { email: "ada.lovelace@example.com" },
          idempotencyKey: "attempt-gh"
        })
      )
      .pipe(Effect.provide(mock.layer))

    expect(result._tag).toBe("requires_action")
    if (result._tag === "requires_action") {
      expect(result.nextAction._tag).toBe("await_mobile_confirmation")
    }
    const received = yield* mock.received
    expect(received[0]?.url).toBe("https://api.flutterwave.com/v3/charges?type=mobile_money_ghana")
    expect(received[0]?.body).toContain('"country":"GH"')
  })
)

it.effect("refuses a mobile money charge in a currency Flutterwave has no wallet endpoint for", () =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([])
    const connector = makeFlutterwaveConnector(config())
    const error = yield* Effect.flip(
      connector
        .authorize(
          authorizeRequest({
            amount: ngn(250_000n),
            paymentMethod: { _tag: "mobile_money", provider: "mtn", phoneNumber: "08012345678" },
            metadata: { email: "ada.lovelace@example.com" }
          })
        )
        .pipe(Effect.provide(mock.layer))
    )

    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("amount.currency")
    }
  })
)

it.effect.each(flutterwaveDeclineTable)(
  "maps processor response $processorResponse to $declineCode",
  (row) =>
    Effect.gen(function*() {
      const mock = yield* makeMockHttpClient([
        {
          method: "POST",
          url: "https://api.flutterwave.com/v3/tokenized-charges",
          responses: [{ body: declineBody(row.processorResponse) }]
        }
      ])
      const connector = makeFlutterwaveConnector(config())
      const error = yield* Effect.flip(connector.authorize(cardRequest()).pipe(Effect.provide(mock.layer)))
      const declined = declaration(error)

      expect(declined?.declineCode).toBe(row.declineCode)
      expect(declined?.rawCode).toBe(row.processorResponse)
      expect(declined?.rawMessage).toBe(row.processorResponse)
    })
)

const silent = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((): Effect.Effect<never> => Effect.never)
)

it.effect("times out when Flutterwave never answers", () =>
  Effect.gen(function*() {
    const connector = makeFlutterwaveConnector(config({ requestTimeoutMs: 30_000 }))
    const fiber = yield* Effect.forkChild(connector.authorize(cardRequest()))
    yield* TestClock.adjust("30 seconds")
    const error = yield* Effect.flip(Fiber.join(fiber))
    expect(error._tag).toBe("ConnectorTimeout")
  }).pipe(Effect.provide(silent))
)

it.effect("reports a 503 as unavailable", () =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([
      {
        method: "POST",
        url: "https://api.flutterwave.com/v3/tokenized-charges",
        responses: [{ status: 503, body: '{"status":"error","message":"Service unavailable","data":null}' }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const error = yield* Effect.flip(connector.authorize(cardRequest()).pipe(Effect.provide(mock.layer)))

    expect(error._tag).toBe("ConnectorUnavailable")
    if (error._tag === "ConnectorUnavailable") {
      expect(error.status).toBe(503)
    }
  })
)

it.effect("reads the retry window from a 429", () =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([
      {
        method: "POST",
        url: "https://api.flutterwave.com/v3/tokenized-charges",
        responses: [{ status: 429, headers: { "retry-after": "2" }, body: '{"status":"error","message":"Too many requests"}' }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const error = yield* Effect.flip(connector.authorize(cardRequest()).pipe(Effect.provide(mock.layer)))

    expect(error._tag).toBe("ConnectorRateLimited")
    if (error._tag === "ConnectorRateLimited") {
      expect(error.retryAfterMs).toBe(2000)
    }
  })
)

it.effect("reports a rejected secret key as an auth failure", () =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([
      {
        method: "POST",
        url: "https://api.flutterwave.com/v3/tokenized-charges",
        responses: [{ status: 401, body: '{"status":"error","message":"Authorization required","data":null}' }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const error = yield* Effect.flip(connector.authorize(cardRequest()).pipe(Effect.provide(mock.layer)))

    expect(error._tag).toBe("ConnectorAuthFailed")
  })
)

it.effect("reports a body it cannot parse as an unexpected response", () =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([
      {
        method: "POST",
        url: "https://api.flutterwave.com/v3/tokenized-charges",
        responses: [{ status: 200, body: "<html>gateway</html>" }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const error = yield* Effect.flip(connector.authorize(cardRequest()).pipe(Effect.provide(mock.layer)))

    expect(error._tag).toBe("ConnectorUnexpectedResponse")
    if (error._tag === "ConnectorUnexpectedResponse") {
      expect(error.status).toBe(200)
      expect(error.bodySnippet).toContain("gateway")
    }
  })
)

it.effect("captures a preauthorized charge by its Flutterwave reference", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("capture-partial.json")
    const mock = yield* makeMockHttpClient([
      {
        method: "POST",
        url: "https://api.flutterwave.com/v3/charges/FLW-MOCK-preauth/capture",
        responses: [{ body }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const result = yield* connector
      .capture({
        paymentId,
        reference: connectorReference("2055478:FLW-MOCK-preauth"),
        amount: ngn(40_000n),
        idempotencyKey: "capture-1"
      })
      .pipe(Effect.provide(mock.layer))

    expect(result._tag).toBe("captured")
    expect(result.reference).toBe(connectorReference("2055478:FLW-MOCK-preauth"))
    expect(result.amount).toEqual(makeMoney(40_000n, "NGN"))

    const received = yield* mock.received
    expect(received[0]?.method).toBe("POST")
    expect(received[0]?.url).toBe("https://api.flutterwave.com/v3/charges/FLW-MOCK-preauth/capture")
    expect(received[0]?.body).toBe('{"amount":"400"}')
    expect(received[0]?.headers["authorization"]).toBe("Bearer flw_test_secret_key")
  })
)

it.effect("captures the full authorized amount", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("capture-full.json")
    const mock = yield* makeMockHttpClient([
      {
        method: "POST",
        url: "https://api.flutterwave.com/v3/charges/FLW-MOCK-preauth/capture",
        responses: [{ body }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const result = yield* connector
      .capture({
        paymentId,
        reference: connectorReference("2055478:FLW-MOCK-preauth"),
        amount: ngn(250_000n),
        idempotencyKey: "capture-full"
      })
      .pipe(Effect.provide(mock.layer))

    expect(result.amount).toEqual(makeMoney(250_000n, "NGN"))
  })
)

it.effect("refuses a reference another connector produced", () =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([])
    const connector = makeFlutterwaveConnector(config())
    const error = yield* Effect.flip(
      connector
        .capture({
          paymentId,
          reference: connectorReference("sim_pay_01ARZ3NDEKTSV4RRFFQ69G5FAV"),
          amount: ngn(40_000n),
          idempotencyKey: "capture-foreign"
        })
        .pipe(Effect.provide(mock.layer))
    )

    expect(error._tag).toBe("ConnectorInvalidRequest")
    if (error._tag === "ConnectorInvalidRequest") {
      expect(error.field).toBe("reference")
    }
  })
)

it.effect("releases a hold without charging the card", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("void-preauth.json")
    const mock = yield* makeMockHttpClient([
      {
        method: "POST",
        url: "https://api.flutterwave.com/v3/charges/FLW-MOCK-preauth/void",
        responses: [{ body }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const result = yield* connector
      .void({
        paymentId,
        reference: connectorReference("2055478:FLW-MOCK-preauth"),
        idempotencyKey: "void-1"
      })
      .pipe(Effect.provide(mock.layer))

    expect(result._tag).toBe("voided")
    expect(result.rawStatus).toBe("voided")
    const received = yield* mock.received
    expect(received[0]?.url).toBe("https://api.flutterwave.com/v3/charges/FLW-MOCK-preauth/void")
  })
)

it.effect("refunds by transaction id and keeps the PSP refund id", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("refund-initiated.json")
    const mock = yield* makeMockHttpClient([
      {
        method: "POST",
        url: "https://api.flutterwave.com/v3/transactions/2055476/refund",
        responses: [{ body }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const result = yield* connector
      .refund({
        paymentId,
        refundId,
        reference: connectorReference("2055476:FLW-MOCK-a1b2c3d4"),
        amount: ngn(250_000n),
        idempotencyKey: "refund-1",
        reason: "Order cancelled"
      })
      .pipe(Effect.provide(mock.layer))

    expect(result._tag).toBe("refunded")
    expect(result.refundReference).toBe(connectorReference("8612"))
    expect(result.amount).toEqual(makeMoney(250_000n, "NGN"))
    expect(result.rawStatus).toBe("completed")

    const received = yield* mock.received
    expect(received[0]?.url).toBe("https://api.flutterwave.com/v3/transactions/2055476/refund")
    expect(received[0]?.body).toBe('{"amount":"2500","comments":"Order cancelled"}')
  })
)

it.effect("reads a settled charge from the verify endpoint", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("transaction-verify-captured.json")
    const mock = yield* makeMockHttpClient([
      {
        method: "GET",
        url: "https://api.flutterwave.com/v3/transactions/2055476/verify",
        responses: [{ body }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const result = yield* connector
      .sync({ reference: connectorReference("2055476:FLW-MOCK-a1b2c3d4") })
      .pipe(Effect.provide(mock.layer))

    expect(result.status._tag).toBe("captured")
    expect(result.fee).toEqual(makeMoney(2500n, "NGN"))
    if (result.status._tag === "captured") {
      expect(result.status.amount).toEqual(makeMoney(250_000n, "NGN"))
    }
    const received = yield* mock.received
    expect(received[0]?.method).toBe("GET")
    expect(received[0]?.body).toBe("")
  })
)

it.effect("reads a decline as a status, not a failed call", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("transaction-verify-declined.json")
    const mock = yield* makeMockHttpClient([
      {
        method: "GET",
        url: "https://api.flutterwave.com/v3/transactions/2055476/verify",
        responses: [{ body }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const result = yield* connector
      .sync({ reference: connectorReference("2055476:FLW-MOCK-a1b2c3d4") })
      .pipe(Effect.provide(mock.layer))

    expect(result.status._tag).toBe("declined")
    if (result.status._tag === "declined") {
      expect(result.status.declineCode).toBe("insufficient_funds")
      expect(result.status.rawCode).toBe("Insufficient funds")
    }
  })
)

it.effect("counts a refund still in flight as pending", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("refund-read-pending.json")
    const mock = yield* makeMockHttpClient([
      {
        method: "GET",
        url: "https://api.flutterwave.com/v3/refunds/74896",
        responses: [{ body }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const status = yield* connector
      .syncRefund({
        refundId,
        reference: connectorReference("2055476:FLW-MOCK-a1b2c3d4"),
        refundReference: "74896"
      })
      .pipe(Effect.provide(mock.layer))

    expect(status._tag).toBe("pending")
    if (status._tag === "pending") {
      expect(status.rawStatus).toBe("pending-momo")
    }
  })
)

it.effect("settles a refund with the transaction currency", () =>
  Effect.gen(function*() {
    const refundBody = yield* fixtures.text("refund-read-completed.json")
    const verifyBody = yield* fixtures.text("transaction-verify-captured.json")
    const mock = yield* makeMockHttpClient([
      { method: "GET", url: "https://api.flutterwave.com/v3/refunds/469462", responses: [{ body: refundBody }] },
      {
        method: "GET",
        url: "https://api.flutterwave.com/v3/transactions/2055476/verify",
        responses: [{ body: verifyBody }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const status = yield* connector
      .syncRefund({
        refundId,
        reference: connectorReference("2055476:FLW-MOCK-a1b2c3d4"),
        refundReference: "469462"
      })
      .pipe(Effect.provide(mock.layer))

    expect(status._tag).toBe("succeeded")
    if (status._tag === "succeeded") {
      expect(status.amount).toEqual(makeMoney(250_000n, "NGN"))
      expect(status.rawStatus).toBe("completed-mpgs")
    }
  })
)

it.effect("carries the PSP error when a refund failed", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("refund-read-failed.json")
    const mock = yield* makeMockHttpClient([
      { method: "GET", url: "https://api.flutterwave.com/v3/refunds/469463", responses: [{ body }] }
    ])
    const connector = makeFlutterwaveConnector(config())
    const status = yield* connector
      .syncRefund({
        refundId,
        reference: connectorReference("2055476:FLW-MOCK-a1b2c3d4"),
        refundReference: "469463"
      })
      .pipe(Effect.provide(mock.layer))

    expect(status._tag).toBe("failed")
    if (status._tag === "failed") {
      expect(status.rawStatus).toBe("failed")
      expect(status.error._tag).toBe("ConnectorDeclined")
    }
  })
)

it.effect("refuses to guess about a refund Flutterwave does not know", () =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([
      {
        method: "GET",
        url: "https://api.flutterwave.com/v3/refunds/999999",
        responses: [{ status: 400, body: '{"status":"error","message":"Error: Refund Id Not Found","data":null}' }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const error = yield* Effect.flip(
      connector
        .syncRefund({
          refundId,
          reference: connectorReference("2055476:FLW-MOCK-a1b2c3d4"),
          refundReference: "999999"
        })
        .pipe(Effect.provide(mock.layer))
    )

    expect(error._tag).toBe("ConnectorInvalidRequest")
  })
)

it.effect("accepts a charge webhook signed with the secret hash", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("charge-webhook.json")
    const mock = yield* makeMockHttpClient([])
    const connector = makeFlutterwaveConnector(config())
    const event = yield* connector
      .parseWebhook(webhookRequest(body, { "verif-hash": secretHash }))
      .pipe(Effect.provide(mock.layer))

    expect(event._tag).toBe("payment")
    if (event._tag === "payment") {
      expect(event.eventId).toBe("charge.completed:2055476")
      expect(event.rawType).toBe("charge.completed")
      expect(event.reference).toBe(connectorReference("2055476:FLW-MOCK-a1b2c3d4"))
      expect(event.status._tag).toBe("captured")
    }
  })
)

it.effect("accepts a webhook that carries the v4 HMAC signature too", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("charge-webhook.json")
    const mock = yield* makeMockHttpClient([])
    const connector = makeFlutterwaveConnector(config())
    const event = yield* connector
      .parseWebhook(
        webhookRequest(body, {
          "verif-hash": secretHash,
          "flutterwave-signature": signatureOf(body)
        })
      )
      .pipe(Effect.provide(mock.layer))

    expect(event._tag).toBe("payment")
  })
)

it.effect("rejects a webhook with a wrong secret hash", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("charge-webhook.json")
    const connector = makeFlutterwaveConnector(config())
    const mock = yield* makeMockHttpClient([])
    const error = yield* Effect.flip(
      connector.verifyWebhook(webhookRequest(body, { "verif-hash": "not-the-hash" })).pipe(Effect.provide(mock.layer))
    )
    expect(error._tag).toBe("ConnectorAuthFailed")
  })
)

it.effect("rejects a webhook with no secret hash header", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("charge-webhook.json")
    const connector = makeFlutterwaveConnector(config())
    const mock = yield* makeMockHttpClient([])
    const error = yield* Effect.flip(
      connector.verifyWebhook(webhookRequest(body, {})).pipe(Effect.provide(mock.layer))
    )
    expect(error._tag).toBe("ConnectorAuthFailed")
  })
)

it.effect("rejects a body that was changed after it was signed", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("charge-webhook.json")
    const signature = signatureOf(body)
    const tampered = body.replace('"amount": 2500', '"amount": 250000')
    const connector = makeFlutterwaveConnector(config())
    const mock = yield* makeMockHttpClient([])
    const error = yield* Effect.flip(
      connector
        .parseWebhook(webhookRequest(tampered, { "verif-hash": secretHash, "flutterwave-signature": signature }))
        .pipe(Effect.provide(mock.layer))
    )
    expect(error._tag).toBe("ConnectorAuthFailed")
  })
)

it.effect("parses a refund webhook with the payment it belongs to", () =>
  Effect.gen(function*() {
    const body = yield* fixtures.text("refund-webhook.json")
    const verifyBody = yield* fixtures.text("transaction-verify-captured.json")
    const mock = yield* makeMockHttpClient([
      {
        method: "GET",
        url: "https://api.flutterwave.com/v3/transactions/2055476/verify",
        responses: [{ body: verifyBody }]
      }
    ])
    const connector = makeFlutterwaveConnector(config())
    const event = yield* connector
      .parseWebhook(webhookRequest(body, { "verif-hash": secretHash }))
      .pipe(Effect.provide(mock.layer))

    expect(event._tag).toBe("refund")
    if (event._tag === "refund") {
      expect(event.eventId).toBe("refund:8612")
      expect(event.reference).toBe(connectorReference("8612"))
      expect(event.paymentReference).toBe(connectorReference("2055476:FLW-MOCK-a1b2c3d4"))
      expect(event.status).toBe("succeeded")
      expect(event.amount).toEqual(makeMoney(250_000n, "NGN"))
    }
  })
)

it.effect("declares only the capabilities it can serve", () =>
  Effect.sync(() => {
    const connector = makeFlutterwaveConnector(config())
    expect(connector.capabilities.connector).toBe("flutterwave")
    expect(connector.capabilities.methods).toEqual(["card", "mobile_money"])
    expect(connector.capabilities.currencies).toContain("XOF")
    expect(connector.capabilities.partialCapture).toBe(true)
    expect(connector.capabilities.webhook).toBe("hmac_sha256")
  })
)
