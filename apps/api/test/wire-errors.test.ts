import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { ErrorTaxonomyResponse, taxonomyResponse } from "@zepay/api-spec"
import { PaymentIntent } from "@zepay/domain"
import {
  addSimulator,
  apiKey,
  authHeaders,
  cardPayment,
  expectErrorBody,
  get,
  post,
  resetData,
  seed
} from "./fixtures.ts"

const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, value: unknown): S["Type"] =>
  Schema.decodeUnknownSync(schema)(value)

const postRaw = (path: string, body: string): Promise<Response> =>
  SELF.fetch(`https://api.zepay.test${path}`, { method: "POST", headers: authHeaders(), body })

describe("fixed error bodies", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("answers a body that is not JSON with the fixed validation body", async () => {
    await expectErrorBody(await postRaw("/v1/payments", "{not json"), {
      status: 422,
      type: "ValidationFailed",
      code: "validation_failed",
      message: "Validation failed: payload request did not decode.",
      retryable: false
    })
  })

  it("answers a body that does not match the schema with the same validation body", async () => {
    await expectErrorBody(await post("/v1/payments", { confirm: true }), {
      status: 422,
      type: "ValidationFailed",
      code: "validation_failed",
      message: "Validation failed: payload request did not decode.",
      retryable: false
    })
  })

  it("answers a payment with no eligible connector", async () => {
    await expectErrorBody(await post("/v1/payments", cardPayment()), {
      status: 422,
      type: "NoEligibleConnector",
      code: "no_eligible_connector",
      message: "No connector is eligible for this payment.",
      retryable: false
    })
  })

  it("answers a simulated decline with the connector's code", async () => {
    await addSimulator()
    // The simulator declines any amount ending in 0002.
    await expectErrorBody(await post("/v1/payments", cardPayment("10002")), {
      status: 402,
      type: "ConnectorDeclined",
      code: "payment_declined",
      message: "The payment was declined by the connector (insufficient_funds).",
      retryable: false,
      extraKeys: ["decline_code"]
    })
  })

  it("answers a cascade in which every account failed", async () => {
    await addSimulator({ failureRate: "1" })
    await expectErrorBody(await post("/v1/payments", cardPayment()), {
      status: 502,
      type: "AllConnectorsFailed",
      code: "all_connectors_failed",
      message: "All 1 connector attempts failed.",
      retryable: false
    })
  })

  it("answers a command on an unknown payment with not found", async () => {
    await expectErrorBody(await post("/v1/payments/pay_01ARZ3NDEKTSV4RRFFQ69G5FAV/capture", {}), {
      status: 404,
      type: "PaymentNotFound",
      code: "payment_not_found",
      message: "The payment pay_01ARZ3NDEKTSV4RRFFQ69G5FAV was not found.",
      retryable: false
    })
  })

  it("answers a capture above the authorized hold", async () => {
    await addSimulator()
    const created = decode(
      PaymentIntent,
      await (await post("/v1/payments", { ...cardPayment("5000"), captureMode: "manual" })).json()
    )
    await expectErrorBody(
      await post(`/v1/payments/${created.id}/capture`, { amount: { currency: "NGN", amount: "9000" } }),
      {
        status: 422,
        type: "AmountExceedsCapturable",
        code: "amount_exceeds_capturable",
        message: "The requested capture of 90.00 NGN exceeds the capturable 50.00 NGN.",
        retryable: false
      }
    )
  })

  it("answers a command the state machine refuses", async () => {
    await addSimulator()
    const created = decode(
      PaymentIntent,
      await (await post("/v1/payments", { ...cardPayment("700"), captureMode: "manual", confirm: false })).json()
    )
    await post(`/v1/payments/${created.id}/cancel`, {})
    await expectErrorBody(await post(`/v1/payments/${created.id}/confirm`, {}), {
      status: 409,
      type: "InvalidTransition",
      code: "invalid_transition",
      message: "A payment cannot move from canceled to processing.",
      retryable: false
    })
  })

  it("answers a defect with the internal body and the caller's trace id", async () => {
    await addSimulator()
    const created = decode(PaymentIntent, await (await post("/v1/payments", cardPayment("1500"))).json())
    await env.DB.prepare(
      `INSERT INTO refunds (id, merchant_id, intent_id, state, amount_minor, currency, refund_json, created_at, updated_at)
       VALUES ('ref_01ARZ3NDEKTSV4RRFFQ69G5FAV', 'mer_01ARZ3NDEKTSV4RRFFQ69G5FAV', ?, 'succeeded', '1', 'NGN', '{"broken":true}', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
    )
      .bind(created.id)
      .run()
    const response = await SELF.fetch("https://api.zepay.test/v1/refunds/ref_01ARZ3NDEKTSV4RRFFQ69G5FAV", {
      headers: { authorization: `Bearer ${apiKey}`, "x-request-id": "trace-wire-errors" }
    })
    const body = await expectErrorBody(response, {
      status: 500,
      type: "InternalError",
      code: "internal_error",
      message: "An unexpected error occurred.",
      retryable: false
    })
    expect(body.error.trace_id).toBe("trace-wire-errors")
  })

  it("publishes forbidden in the taxonomy, which no route answers yet", async () => {
    const taxonomy = decode(ErrorTaxonomyResponse, await (await get("/v1/errors")).json())
    expect(taxonomy.errors.filter((entry) => entry.code === "forbidden")).toEqual([
      { tag: "Forbidden", kind: "payment", code: "forbidden", httpStatus: 403, retryable: false }
    ])
  })

  it("serves the whole taxonomy to a caller with no key", async () => {
    const response = await SELF.fetch("https://api.zepay.test/v1/errors")

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(taxonomyResponse)
  })
})
