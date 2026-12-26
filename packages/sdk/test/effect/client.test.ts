import { describe, expect, expectTypeOf, it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { toWireError } from "@zepay/api-spec"
import {
  AttemptId,
  ConnectorAccountId,
  MerchantId,
  PaymentId,
  RefundId,
  connectorErrorSamples,
  paymentErrorSamples
} from "@zepay/domain"
import type { ConnectorName } from "@zepay/api-spec"
import { defineConfig } from "../../src/config.ts"
import { ApiError, RequestFailed, makeZepayClient } from "../../src/effect/index.ts"
import type { ZepayClient, ZepayFailure } from "../../src/effect/index.ts"
import { groupIdentifiers, testClient, testOperatorClient } from "./support.ts"
import type { RecordedRequest } from "./support.ts"

const paymentId = Schema.decodeSync(PaymentId)("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const merchantId = Schema.decodeSync(MerchantId)("mer_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const refundId = Schema.decodeSync(RefundId)("ref_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const attemptId = Schema.decodeSync(AttemptId)("att_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const connectorAccountId = Schema.decodeSync(ConnectorAccountId)("ca_01ARZ3NDEKTSV4RRFFQ69G5FAV")

const traceId = "trace_01ARZ3NDEKTSV4RRFFQ69G5FAV"
const createdAt = "2026-01-01T00:00:00.000Z"

const paymentBody = {
  id: paymentId,
  merchantId,
  amount: { currency: "EUR", amount: "1050" },
  captureMode: "automatic",
  state: "requires_capture",
  attempts: [],
  metadata: {},
  createdAt,
  updatedAt: createdAt
}

const refundBody = {
  id: refundId,
  intentId: paymentId,
  amount: { currency: "EUR", amount: "1050" },
  state: "succeeded",
  createdAt,
  updatedAt: createdAt
}

const reply = (status: number, body: unknown) => () => ({ status, body })

const single = (requests: ReadonlyArray<RecordedRequest>): RecordedRequest | undefined => {
  expect(requests).toHaveLength(1)
  return requests.at(0)
}

const failureOf = <A>(effect: Effect.Effect<A, ZepayFailure>): Effect.Effect<ZepayFailure> =>
  Effect.matchEffect(effect, {
    onFailure: (failure) => Effect.succeed(failure),
    onSuccess: () => Effect.die("expected the call to fail")
  })

const expectApiError = (failure: ZepayFailure): void => {
  expect(failure).toBeInstanceOf(ApiError)
  expect(failure._tag).toBe("ApiError")
}

describe("surface", () => {
  it("exposes one accessor per merchant group declared in the definition", async () => {
    const { client } = testClient(reply(200, { ok: true, version: "0.0.0" }))
    const zepay = await Effect.runPromise(client)

    // `media` carries the one picture upload that is a plain multipart POST
    // outside the typed definition, because a Worker has no filesystem for the
    // platform's buffered multipart decoder.
    expect(Object.keys(zepay).sort()).toEqual(
      [...groupIdentifiers.filter((group) => group !== "admin" && group !== "authCallback"), "media"].sort()
    )
  })

  it("exposes the operator group on the operator client", async () => {
    const { client } = testOperatorClient(reply(200, { data: [], hasMore: false }))
    const operator = await Effect.runPromise(client)

    expect(Object.keys(operator)).toEqual(["admin"])
  })
})

describe("requests", () => {
  it("creates a merchant with the operator token", async () => {
    const merchantBody = {
      id: merchantId,
      name: "Acme",
      country: "NG",
      status: "active",
      createdAt,
      updatedAt: createdAt
    }
    const { client, requests } = testOperatorClient(reply(201, merchantBody), { operatorToken: "op_test" })
    const operator = await Effect.runPromise(client)

    const created = await Effect.runPromise(
      operator.admin.createMerchant({ name: "Acme", country: "NG" }, "merchant-key")
    )

    expect(created.id).toBe(merchantId)
    const request = single(requests)
    expect(request?.method).toBe("POST")
    expect(request?.url).toBe("https://api.test/admin/v1/merchants")
    expect(request?.headers.authorization).toBe("Bearer op_test")
    expect(request?.headers["idempotency-key"]).toBe("merchant-key")
    expect(JSON.parse(request?.body ?? "")).toEqual({ name: "Acme", country: "NG" })
  })

  it("says what a user can use, by the product's name or its ID", async () => {
    const productId = "prod_01ARZ3NDEKTSV4RRFFQ69G5FAV"
    const { client } = testClient(reply(200, { userId: "user_123", products: [{ productId, key: "pro", name: "Pro", kind: "purchase", since: createdAt }] }))
    const access = await Effect.runPromise(client.pipe(Effect.flatMap((zepay) => zepay.access.get("user_123"))))

    expect(access.products).toHaveLength(1)
    expect([access.has("pro"), access.has(productId), access.has("starter")]).toEqual([true, true, false])
  })

  it("takes the names that are in the file, or any without one", () => {
    const shop = defineConfig({ products: { pro: { name: "Pro", prices: { monthly: { every: "month", amounts: { XOF: 5000 } } } } } })
    const named = makeZepayClient<typeof shop>({ baseUrl: "https://api.test" })
    type Client = Effect.Success<typeof named>
    type Request = Parameters<Client["checkouts"]["create"]>[0]
    type UserAccess = Effect.Success<ReturnType<Client["access"]["get"]>>

    expectTypeOf<Request["productId"]>().toEqualTypeOf<"pro" | "pro.monthly" | `prod_${string}`>()
    expectTypeOf<Request["priceId"]>().toEqualTypeOf<"monthly" | `price_${string}` | undefined>()
    expectTypeOf<Parameters<UserAccess["has"]>[0]>().toEqualTypeOf<"pro" | `prod_${string}`>()
    expectTypeOf<Parameters<ZepayClient["checkouts"]["create"]>[0]["productId"]>().toEqualTypeOf<string>()
  })

  it("reads the signed-in merchant with the secret key", async () => {
    const merchantBody = { id: merchantId, name: "Acme", named: true, country: "NG", mode: "live", live: true }
    const { client, requests } = testClient(reply(200, merchantBody))
    const zepay = await Effect.runPromise(client)

    const profile = await Effect.runPromise(zepay.merchant.get())

    expect(profile).toEqual(merchantBody)
    const request = single(requests)
    expect(request?.method).toBe("GET")
    expect(request?.url).toBe("https://api.test/v1/merchant")
    expect(request?.headers.authorization).toBe("Bearer sk_test_123")
  })

  it("creates a payment with the injected idempotency key", async () => {
    const { client, requests } = testClient(reply(201, paymentBody), { idempotencyKey: "generated-key" })
    const zepay = await Effect.runPromise(client)

    const created = await Effect.runPromise(
      zepay.payments.create({ amount: { currency: "EUR", amount: 1050n } })
    )

    expect(created.id).toBe(paymentId)
    expect(created.amount).toEqual({ currency: "EUR", amount: 1050n })
    const request = single(requests)
    expect(request?.method).toBe("POST")
    expect(request?.url).toBe("https://api.test/v1/payments")
    expect(request?.headers.authorization).toBe("Bearer sk_test_123")
    expect(request?.headers["idempotency-key"]).toBe("generated-key")
    expect(JSON.parse(request?.body ?? "")).toEqual({ amount: { amount: "1050", currency: "EUR" } })
  })

  it("prefers the caller key and falls back when it is empty", async () => {
    const { client, requests } = testClient(reply(201, paymentBody), { idempotencyKey: "generated-key" })
    const zepay = await Effect.runPromise(client)

    await Effect.runPromise(zepay.payments.create({ amount: { currency: "EUR", amount: 1050n } }, "caller-key"))
    await Effect.runPromise(zepay.payments.create({ amount: { currency: "EUR", amount: 1050n } }, ""))

    expect(requests.map((request) => request.headers["idempotency-key"])).toEqual(["caller-key", "generated-key"])
  })

  it("captures with the payment id in the path and the amount in the body", async () => {
    const { client, requests } = testClient(reply(200, paymentBody))
    const zepay = await Effect.runPromise(client)

    await Effect.runPromise(
      zepay.payments.capture(paymentId, { amount: { currency: "EUR", amount: 1050n } }, "capture-key")
    )

    const request = single(requests)
    expect(request?.method).toBe("POST")
    expect(request?.url).toBe(`https://api.test/v1/payments/${paymentId}/capture`)
    expect(request?.headers["idempotency-key"]).toBe("capture-key")
    expect(JSON.parse(request?.body ?? "")).toEqual({ amount: { amount: "1050", currency: "EUR" } })
  })

  it("creates a refund with the payment id and the caller key", async () => {
    const { client, requests } = testClient(reply(201, refundBody))
    const zepay = await Effect.runPromise(client)

    const refund = await Effect.runPromise(
      zepay.refunds.create({ paymentId, amount: { currency: "EUR", amount: 1050n } }, "refund-key")
    )

    expect(refund.state).toBe("succeeded")
    const request = single(requests)
    expect(request?.url).toBe("https://api.test/v1/refunds")
    expect(request?.headers["idempotency-key"]).toBe("refund-key")
    expect(JSON.parse(request?.body ?? "")).toEqual({ paymentId, amount: { amount: "1050", currency: "EUR" } })
  })

  it("authorizes the tokens group with the publishable key middleware", async () => {
    const { client, requests } = testClient(reply(201, { id: "tok_01ARZ3NDEKTSV4RRFFQ69G5FAV" }))
    const zepay = await Effect.runPromise(client)

    const token = await Effect.runPromise(
      zepay.tokens.create({ card: { number: "4242424242424242", expMonth: 1, expYear: 2030, cvc: "123" } })
    )

    expect(token.id).toBe("tok_01ARZ3NDEKTSV4RRFFQ69G5FAV")
    const request = single(requests)
    expect(request?.url).toBe("https://api.test/v1/tokens")
    expect(request?.headers.authorization).toBe("Bearer sk_test_123")
    expect(request?.headers["idempotency-key"]).toBe("generated-key")
  })

  it("sends list filters without an idempotency key", async () => {
    const { client, requests } = testClient(reply(200, { data: [], hasMore: false }))
    const zepay = await Effect.runPromise(client)

    await Effect.runPromise(zepay.payments.list({ limit: 25, state: "succeeded" }))

    const request = single(requests)
    const url = new URL(request?.url ?? "")
    expect(request?.method).toBe("GET")
    expect(url.pathname).toBe("/v1/payments")
    expect(url.searchParams.get("limit")).toBe("25")
    expect(url.searchParams.get("state")).toBe("succeeded")
    expect(request?.headers["idempotency-key"]).toBeUndefined()
  })

  it("passes the connector and account id for an inbound psp webhook", async () => {
    const connector: ConnectorName = "stripe"
    const { client, requests } = testClient(reply(200, { received: true }))
    const zepay = await Effect.runPromise(client)

    const acknowledgement = await Effect.runPromise(zepay.pspWebhooks.receive(connector, connectorAccountId, "{}"))

    expect(acknowledgement.received).toBe(true)
    expect(single(requests)?.url).toBe(`https://api.test/webhooks/stripe/${connectorAccountId}`)
  })
})

describe("failures", () => {
  it("decodes a declined payment into the typed tag", async () => {
    const wire = toWireError(connectorErrorSamples.ConnectorDeclined, { traceId })
    const { client } = testClient(reply(wire.status, wire.body))
    const zepay = await Effect.runPromise(client)

    const failure = await Effect.runPromise(
      failureOf(zepay.payments.create({ amount: { currency: "EUR", amount: 1050n } }))
    )
    expectApiError(failure)
    if (failure._tag !== "ApiError") {
      return
    }

    expect(failure.type).toBe("ConnectorDeclined")
    expect(failure.code).toBe(wire.body.error.code)
    expect(Option.getOrUndefined(failure.declineCode)).toBe("generic_decline")
    expect(failure.traceId).toBe(traceId)
    expect(failure.docUrl.endsWith(`#${wire.body.error.code}`)).toBe(true)
  })

  it("keeps the attempt id the server sends", async () => {
    const wire = toWireError(paymentErrorSamples.AllConnectorsFailed, { traceId, attemptId })
    const { client } = testClient(reply(wire.status, wire.body))
    const zepay = await Effect.runPromise(client)

    const failure = await Effect.runPromise(
      failureOf(zepay.payments.capture(paymentId, { amount: { currency: "EUR", amount: 1050n } }))
    )
    expectApiError(failure)
    if (failure._tag !== "ApiError") {
      return
    }

    expect(failure.type).toBe("AllConnectorsFailed")
    expect(Option.getOrUndefined(failure.attemptId)).toBe(attemptId)
  })

  it("maps an unauthorized answer to the typed tag", async () => {
    const wire = toWireError(paymentErrorSamples.Unauthorized, { traceId })
    const { client } = testClient(reply(wire.status, wire.body))
    const zepay = await Effect.runPromise(client)

    const failure = await Effect.runPromise(failureOf(zepay.errors.taxonomy()))
    expectApiError(failure)
    if (failure._tag !== "ApiError") {
      return
    }

    expect(failure.type).toBe("Unauthorized")
  })

  it("maps an undeclared status to a request failure", async () => {
    const { client } = testClient(reply(502, { message: "bad gateway" }))
    const zepay = await Effect.runPromise(client)

    const failure = await Effect.runPromise(failureOf(zepay.payments.get(paymentId)))

    expect(failure).toBeInstanceOf(RequestFailed)
    if (failure._tag !== "RequestFailed") {
      return
    }
    expect(failure.reason).toBe("decode")
  })

  it("maps a success body that misses the schema to a request failure", async () => {
    const { client } = testClient(reply(200, { id: "not-a-payment" }))
    const zepay = await Effect.runPromise(client)

    const failure = await Effect.runPromise(failureOf(zepay.payments.get(paymentId)))

    if (failure._tag !== "RequestFailed") {
      return
    }
    expect(failure.reason).toBe("schema")
  })
})
