import { env } from "cloudflare:workers"
import { Effect, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { PaymentCreateRequest } from "@zepay/api-spec"
import { MerchantId, PaymentIntent, Refund } from "@zepay/domain"
import { findIdempotency, reserveIdempotency, reservedStatusCode } from "../src/db/idempotency.ts"
import type { IdempotencyRow } from "../src/db/idempotency.ts"
import { requestHash } from "../src/payments/client.ts"
import {
  addSimulator,
  cardPayment,
  eventsOf,
  expectErrorBody,
  ledgerNet,
  merchantId,
  postWithKey,
  resetData,
  seed
} from "./fixtures.ts"

const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, value: unknown): S["Type"] =>
  Schema.decodeUnknownSync(schema)(value)

const merchant = decode(MerchantId, merchantId)

const reservation = (key: string, paymentId: string): IdempotencyRow => ({
  merchant_id: merchant,
  key,
  request_hash: "hash",
  payment_id: paymentId,
  status_code: reservedStatusCode,
  response_json: "",
  created_at: "2026-01-01T00:00:00.000Z"
})

const paymentCount = async (): Promise<number> => {
  const row = await env.DB.prepare("SELECT COUNT(*) AS total FROM payments").first<{ total: number }>()
  return row?.total ?? 0
}

describe("idempotency", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("gives one of two concurrent reservations the key", async () => {
    const [first, second] = await Promise.all([
      Effect.runPromise(reserveIdempotency(env.DB, reservation("idem_race", "pay_01ARZ3NDEKTSV4RRFFQ69G5FAV"))),
      Effect.runPromise(reserveIdempotency(env.DB, reservation("idem_race", "pay_01ARZ3NDEKTSV4RRFFQ69G5FBW")))
    ])
    expect([first, second].filter(Boolean)).toHaveLength(1)
  })

  it("mints one payment when two requests create with one key", async () => {
    await addSimulator()
    const key = crypto.randomUUID()
    const [left, right] = await Promise.all([
      postWithKey("/v1/payments", cardPayment("1500"), key),
      postWithKey("/v1/payments", cardPayment("1500"), key)
    ])

    expect(left.status).toBe(201)
    expect(right.status).toBe(201)
    const [leftBody, rightBody] = await Promise.all([left.text(), right.text()])
    expect(rightBody).toBe(leftBody)

    const payment = decode(PaymentIntent, JSON.parse(leftBody))
    expect(await paymentCount()).toBe(1)
    expect(await eventsOf(payment.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "payment_authorized",
      "payment_captured"
    ])
  })

  it("captures once when two requests capture with one key", async () => {
    await addSimulator()
    const created = decode(
      PaymentIntent,
      await (await postWithKey("/v1/payments", { ...cardPayment("1500"), captureMode: "manual" }, crypto.randomUUID())).json()
    )
    const key = crypto.randomUUID()
    const [left, right] = await Promise.all([
      postWithKey(`/v1/payments/${created.id}/capture`, {}, key),
      postWithKey(`/v1/payments/${created.id}/capture`, {}, key)
    ])

    expect(left.status).toBe(200)
    expect(right.status).toBe(200)
    const [leftBody, rightBody] = await Promise.all([left.text(), right.text()])
    expect(rightBody).toBe(leftBody)
    expect(decode(PaymentIntent, JSON.parse(leftBody)).state).toBe("succeeded")
    expect(await ledgerNet("captured")).toBe(-1500n)
    expect(await eventsOf(created.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "payment_authorized",
      "payment_captured"
    ])
  })

  it("refunds once when two requests refund with one key", async () => {
    await addSimulator()
    const created = decode(
      PaymentIntent,
      await (await postWithKey("/v1/payments", cardPayment("1500"), crypto.randomUUID())).json()
    )
    const key = crypto.randomUUID()
    const request = { paymentId: created.id, amount: { currency: "NGN", amount: "500" } }
    const [left, right] = await Promise.all([
      postWithKey("/v1/refunds", request, key),
      postWithKey("/v1/refunds", request, key)
    ])

    expect(left.status).toBe(201)
    expect(right.status).toBe(201)
    const [leftBody, rightBody] = await Promise.all([left.text(), right.text()])
    expect(rightBody).toBe(leftBody)
    expect(decode(Refund, JSON.parse(leftBody)).state).toBe("succeeded")

    const rows = await env.DB.prepare("SELECT id FROM refunds").all<{ id: string }>()
    expect(rows.results).toHaveLength(1)
    expect(await ledgerNet("refunded")).toBe(-500n)
  })

  it("replays a refund retried with the same key and body", async () => {
    await addSimulator()
    const created = decode(
      PaymentIntent,
      await (await postWithKey("/v1/payments", cardPayment("1500"), crypto.randomUUID())).json()
    )
    const key = crypto.randomUUID()
    const request = { paymentId: created.id, amount: { currency: "NGN", amount: "500" } }
    const first = await postWithKey("/v1/refunds", request, key)
    const firstBody = await first.text()
    const retry = await postWithKey("/v1/refunds", request, key)

    expect(first.status).toBe(201)
    expect(retry.status).toBe(201)
    expect(await retry.text()).toBe(firstBody)
    const refund = decode(Refund, JSON.parse(firstBody))
    expect(decode(Refund, JSON.parse(await (await postWithKey("/v1/refunds", request, key)).text())).id).toBe(refund.id)
  })

  it("rejects a refund whose body changed under the same key", async () => {
    await addSimulator()
    const created = decode(
      PaymentIntent,
      await (await postWithKey("/v1/payments", cardPayment("1500"), crypto.randomUUID())).json()
    )
    const key = crypto.randomUUID()
    await postWithKey("/v1/refunds", { paymentId: created.id, amount: { currency: "NGN", amount: "500" } }, key)
    const conflict = await postWithKey(
      "/v1/refunds",
      { paymentId: created.id, amount: { currency: "NGN", amount: "600" } },
      key
    )
    await expectErrorBody(conflict, {
      status: 409,
      type: "IdempotencyConflict",
      code: "idempotency_conflict",
      message: `The idempotency key ${key} was already used with a different request.`,
      retryable: false
    })
  })

  it("finishes a reservation a request left behind and keeps its payment", async () => {
    await addSimulator()
    const key = crypto.randomUUID()
    const reservedPaymentId = "pay_01ARZ3NDEKTSV4RRFFQ69G5FAV"
    const payload = decode(PaymentCreateRequest, cardPayment("1200"))
    const hash = await Effect.runPromise(
      requestHash(`create:${JSON.stringify(Schema.encodeSync(PaymentCreateRequest)(payload))}`)
    )
    await env.DB.prepare(
      `INSERT INTO idempotency_keys (merchant_id, key, request_hash, payment_id, status_code, response_json, created_at)
       VALUES (?, ?, ?, ?, ?, '', ?)`
    )
      .bind(merchant, key, hash, reservedPaymentId, reservedStatusCode, "2026-01-01T00:00:00.000Z")
      .run()

    const response = await postWithKey("/v1/payments", cardPayment("1200"), key)
    expect(response.status).toBe(201)
    expect(decode(PaymentIntent, await response.json()).id).toBe(reservedPaymentId)
    expect(await paymentCount()).toBe(1)

    const row = await Effect.runPromise(findIdempotency(env.DB, merchant, key))
    expect(row?.status_code).toBe(201)
    expect(row?.response_json).not.toBe("")
  })
})
