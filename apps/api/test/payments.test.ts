import { env } from "cloudflare:workers"
import { SELF } from "cloudflare:test"
import { Effect, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { PaymentEvent, PaymentId, PaymentIntent, Refund, paymentStates } from "@zepay/domain"
import { PaymentCounts, PaymentView } from "@zepay/api-spec"
import { projectPayment } from "../src/db/payments.ts"
import {
  addSimulator,
  apiKey,
  cardPayment,
  expectErrorBody,
  get,
  otherMerchantId,
  post,
  postWithKey,
  preferAccount,
  resetData,
  seed,
  seedMerchant
} from "./fixtures.ts"

const Page = Schema.Struct({
  data: Schema.Array(PaymentIntent),
  hasMore: Schema.Boolean,
  nextCursor: Schema.optionalKey(Schema.String)
})

const EventPage = Schema.Struct({
  data: Schema.Array(PaymentEvent),
  hasMore: Schema.Boolean
})

const Counts = Schema.Struct({
  all: Schema.Int,
  succeeded: Schema.Int,
  declined: Schema.Int,
  failed: Schema.Int,
  inReview: Schema.Int,
  needsAction: Schema.Int,
  canceled: Schema.Int
})

const RefundCounts = Schema.Struct({
  all: Schema.Int,
  succeeded: Schema.Int,
  pending: Schema.Int,
  failed: Schema.Int
})

const ConnectorAccountPage = Schema.Struct({
  data: Schema.Array(Schema.Struct({ id: Schema.String, connector: Schema.String })),
  hasMore: Schema.Boolean
})

const RoutingDocument = Schema.Struct({
  maxAttempts: Schema.Int,
  optimize: Schema.optionalKey(Schema.String)
})

const Taxonomy = Schema.Struct({
  errors: Schema.Array(Schema.Struct({ tag: Schema.String, code: Schema.String }))
})

const Analytics = Schema.Struct({ payments: Schema.Int })

const OpenApi = Schema.Struct({
  info: Schema.Struct({ title: Schema.String }),
  paths: Schema.Record(Schema.String, Schema.Unknown)
})

const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  value: unknown
): S["Type"] => Schema.decodeUnknownSync(schema)(value)

const eventsOf = async (intentId: string): Promise<ReadonlyArray<string>> => {
  const rows = await env.DB.prepare(
    "SELECT tag FROM payment_events WHERE intent_id = ? ORDER BY sequence ASC"
  )
    .bind(intentId)
    .all<{ tag: string }>()
  return rows.results.map((row) => row.tag)
}

const ledgerNet = async (account: string): Promise<bigint> => {
  const row = await env.DB.prepare(
    `SELECT CAST(COALESCE(SUM(CASE WHEN direction = 'credit' THEN CAST(amount_minor AS INTEGER) ELSE -CAST(amount_minor AS INTEGER) END), 0) AS TEXT) AS net
     FROM ledger_entries WHERE account = ?`
  )
    .bind(account)
    .first<{ net: string }>()
  return BigInt(row?.net ?? "0")
}

describe("payments", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("takes a payment from create through capture to refund", async () => {
    await addSimulator()
    const created = await post("/v1/payments", cardPayment())
    expect(created.status).toBe(201)
    const payment = decode(PaymentIntent, await created.json())

    expect(payment.state).toBe("succeeded")
    expect(payment.amount).toEqual({ amount: 5000n, currency: "NGN" })
    expect(payment.attempts).toHaveLength(1)
    expect(payment.attempts[0]?.result).toBe("captured")
    expect(payment.attempts[0]?.routingDecision?.strategy).toBe("only_eligible")

    expect(await eventsOf(payment.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "payment_authorized",
      "payment_captured"
    ])
    // The authorize hold nets to zero once the capture posts, and the capture
    // moves the full amount into the captured account.
    expect(await ledgerNet("authorized")).toBe(0n)
    expect(await ledgerNet("captured")).toBe(-5000n)
    expect(await ledgerNet("merchant_receivable")).toBe(5000n)

    const refunded = await post("/v1/refunds", {
      paymentId: payment.id,
      amount: { currency: "NGN", amount: "2000" }
    })
    expect(refunded.status).toBe(201)
    const refund = decode(Refund, await refunded.json())
    expect(refund.state).toBe("succeeded")
    expect(refund.amount.amount).toBe(2000n)
    expect(await ledgerNet("refunded")).toBe(-2000n)

    const fetched = await get(`/v1/refunds/${refund.id}`)
    expect(fetched.status).toBe(200)
    expect(decode(Refund, await fetched.json()).id).toBe(refund.id)
  })

  it("captures a manual payment in two parts", async () => {
    await addSimulator()
    const created = await post("/v1/payments", { ...cardPayment(), captureMode: "manual" })
    expect(created.status).toBe(201)
    const payment = decode(PaymentIntent, await created.json())
    expect(payment.state).toBe("requires_capture")

    const partial = await post(`/v1/payments/${payment.id}/capture`, {
      amount: { currency: "NGN", amount: "1000" }
    })
    expect(partial.status).toBe(200)
    expect(decode(PaymentIntent, await partial.json()).state).toBe("partially_captured")
    expect(await ledgerNet("captured")).toBe(-1000n)

    const rest = await post(`/v1/payments/${payment.id}/capture`, {
      amount: { currency: "NGN", amount: "4000" }
    })
    expect(rest.status).toBe(200)
    expect(decode(PaymentIntent, await rest.json()).state).toBe("succeeded")
    expect(await ledgerNet("captured")).toBe(-5000n)
  })

  it("cascades to the second connector when the first is down", async () => {
    const down = await addSimulator({ failureRate: "1" })
    const up = await addSimulator()
    // A strong success record on the broken account puts it first, so the
    // cascade is deterministic instead of depending on a Thompson draw.
    await preferAccount(down.id)
    const created = await post("/v1/payments", cardPayment())
    expect(created.status).toBe(201)
    const payment = decode(PaymentIntent, await created.json())

    expect(payment.state).toBe("succeeded")
    expect(payment.attempts).toHaveLength(2)
    const [first, second] = payment.attempts
    expect(first?.connectorAccountId).toBe(down.id)
    expect(first?.result).toBe("failed")
    expect(first?.error?._tag).toBe("ConnectorUnavailable")
    expect(first?.routingDecision?.candidates.length).toBe(2)
    expect(second?.connectorAccountId).toBe(up.id)
    expect(second?.result).toBe("captured")
    expect(second?.routingDecision?.candidates.length).toBe(2)

    expect(await eventsOf(payment.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "attempt_recorded",
      "payment_authorized",
      "payment_captured"
    ])
  })

  it("replays an idempotency key and rejects a different body on the same key", async () => {
    await addSimulator()
    const key = crypto.randomUUID()
    const first = await postWithKey("/v1/payments", cardPayment("1500"), key)
    expect(first.status).toBe(201)
    const firstBody = await first.text()

    const replay = await postWithKey("/v1/payments", cardPayment("1500"), key)
    expect(replay.status).toBe(201)
    expect(await replay.text()).toBe(firstBody)

    const conflict = await postWithKey("/v1/payments", cardPayment("2500"), key)
    await expectErrorBody(conflict, {
      status: 409,
      type: "IdempotencyConflict",
      code: "idempotency_conflict",
      message: `The idempotency key ${key} was already used with a different request.`,
      retryable: false
    })
  })

  it("answers a missing key with the fixed unauthorized body", async () => {
    const response = await get("/v1/payments/pay_01ARZ3NDEKTSV4RRFFQ69G5FAV", "")
    await expectErrorBody(response, {
      status: 401,
      type: "Unauthorized",
      code: "unauthorized",
      message: "The API key is missing or invalid.",
      retryable: false
    })
  })

  it("answers an unknown payment with the fixed not-found body", async () => {
    const response = await get("/v1/payments/pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
    await expectErrorBody(response, {
      status: 404,
      type: "PaymentNotFound",
      code: "payment_not_found",
      message: "The payment pay_01ARZ3NDEKTSV4RRFFQ69G5FAV was not found.",
      retryable: false
    })
  })

  it("answers a capture that exceeds the authorized amount with 422", async () => {
    await addSimulator()
    const created = await post("/v1/payments", { ...cardPayment(), captureMode: "manual" })
    const payment = decode(PaymentIntent, await created.json())
    const response = await post(`/v1/payments/${payment.id}/capture`, {
      amount: { currency: "NGN", amount: "9000" }
    })
    await expectErrorBody(response, {
      status: 422,
      type: "AmountExceedsCapturable",
      code: "amount_exceeds_capturable",
      message: "The requested capture of 90.00 NGN exceeds the capturable 50.00 NGN.",
      retryable: false
    })
  })

  it("counts each outcome group and keeps the list in step with it", async () => {
    await addSimulator()
    const succeeded = decode(PaymentIntent, await (await post("/v1/payments", cardPayment("5000"))).json())
    await post("/v1/payments", cardPayment("2"))
    await post("/v1/payments", cardPayment("500"))
    decode(
      PaymentIntent,
      await (await post("/v1/payments", { ...cardPayment("7000"), captureMode: "manual" })).json()
    )
    const cancelable = decode(
      PaymentIntent,
      await (await post("/v1/payments", { ...cardPayment("9000"), captureMode: "manual" })).json()
    )
    const canceled = await post(`/v1/payments/${cancelable.id}/cancel`, {})
    expect(canceled.status).toBe(200)

    const response = await get("/v1/payments/counts")
    expect(response.status).toBe(200)
    const counts = decode(Counts, await response.json())
    expect(counts).toEqual({
      all: 5,
      succeeded: 1,
      declined: 1,
      failed: 1,
      inReview: 0,
      needsAction: 1,
      canceled: 1
    })

    // Each tab's count is the size of the list that tab opens.
    for (const [group, expected] of [
      ["succeeded", counts.succeeded],
      ["declined", counts.declined],
      ["failed", counts.failed],
      ["needs_action", counts.needsAction],
      ["canceled", counts.canceled]
    ] as const) {
      const listed = await get(`/v1/payments?group=${group}&limit=100`)
      expect(listed.status).toBe(200)
      expect(decode(Page, await listed.json()).data).toHaveLength(expected)
    }

    const dollars = await get("/v1/payments/counts?currency=USD")
    expect(decode(Counts, await dollars.json())).toEqual({
      all: 0,
      succeeded: 0,
      declined: 0,
      failed: 0,
      inReview: 0,
      needsAction: 0,
      canceled: 0
    })

    const refunded = await post("/v1/refunds", { paymentId: succeeded.id })
    expect(refunded.status).toBe(201)
    const refundCounts = await get("/v1/refunds/counts")
    expect(refundCounts.status).toBe(200)
    expect(decode(RefundCounts, await refundCounts.json())).toEqual({
      all: 1,
      succeeded: 1,
      pending: 0,
      failed: 0
    })
  })

  it("puts a payment in every state into exactly one status tab", async () => {
    await addSimulator()
    const captured = decode(PaymentIntent, await (await post("/v1/payments", cardPayment("5000"))).json())
    await post("/v1/payments", cardPayment("2"))
    const declined = decode(Page, await (await get("/v1/payments?group=declined")).json()).data[0]
    if (declined === undefined) {
      throw new Error("the simulator must decline this amount")
    }
    const variants: ReadonlyArray<PaymentIntent> = [
      ...paymentStates.map((state) => ({ ...captured, state })),
      {
        ...captured,
        state: "requires_capture",
        fraud: {
          decision: "review",
          score: 80,
          source: "builtin",
          reasons: [],
          checkedAt: captured.createdAt
        }
      },
      declined
    ]
    const copies = variants.map((copy, index) => ({
      ...copy,
      id: Schema.decodeUnknownSync(PaymentId)(`pay_01ARZ3NDEKTSV4RRFFQ69G5F${String(index).padStart(2, "0")}`)
    }))
    for (const copy of copies) {
      await Effect.runPromise(projectPayment(env.DB, copy))
    }

    const counts = decode(PaymentCounts, await (await get("/v1/payments/counts")).json())
    const listed: Array<string> = []
    const tabs = [
      "succeeded",
      "declined",
      "failed",
      "recovering",
      "in_review",
      "needs_action",
      "canceled"
    ] as const
    for (const group of tabs) {
      const page = decode(Page, await (await get(`/v1/payments?group=${group}&limit=100`)).json())
      listed.push(...page.data.map((payment) => payment.id))
    }
    const all = decode(Page, await (await get("/v1/payments?limit=100")).json())
    expect(listed.toSorted()).toEqual(all.data.map((payment) => payment.id).toSorted())
    expect(
      counts.succeeded + counts.declined + counts.failed + counts.recovering + counts.inReview +
        counts.needsAction + counts.canceled
    ).toBe(counts.all)
    expect(counts.all).toBe(copies.length + 2)
  })

  it("groups payments by who has to act next", async () => {
    await addSimulator()
    const captured = decode(PaymentIntent, await (await post("/v1/payments", cardPayment("5000"))).json())
    const variants: ReadonlyArray<PaymentIntent> = [
      ...paymentStates.map((state) => ({ ...captured, state })),
      {
        ...captured,
        state: "requires_capture",
        fraud: { decision: "review", score: 80, source: "builtin", reasons: [], checkedAt: captured.createdAt }
      }
    ]
    for (const [index, copy] of variants.entries()) {
      const id = Schema.decodeUnknownSync(PaymentId)(`pay_01ARZ3NDEKTSV4RRFFQ69G5F${String(index).padStart(2, "0")}`)
      await Effect.runPromise(projectPayment(env.DB, { ...copy, id }))
    }

    const statesOf = async (group: string): Promise<ReadonlyArray<string>> =>
      decode(Page, await (await get(`/v1/payments?group=${group}&limit=100`)).json()).data
        .map((payment) => payment.state)
        .toSorted()
    expect(await statesOf("needs_you")).toEqual(["partially_captured", "requires_capture", "requires_capture"])
    expect(await statesOf("waiting")).toEqual([
      "processing",
      "recovering",
      "requires_action",
      "requires_confirmation",
      "requires_payment_method"
    ])
    const counts = decode(PaymentCounts, await (await get("/v1/payments/counts")).json())
    expect(counts.needsYou).toBe(3)
    expect(counts.waiting).toBe(5)

    const otherKey = `sk_test_${"b".repeat(48)}`
    await seedMerchant(otherMerchantId, otherKey)
    const theirs = decode(PaymentCounts, await (await get("/v1/payments/counts", otherKey)).json())
    expect([theirs.needsYou, theirs.waiting]).toEqual([0, 0])
  })

  it("filters payments and counts by how the shopper paid", async () => {
    await addSimulator()
    const card = decode(PaymentIntent, await (await post("/v1/payments", cardPayment("5000"))).json())
    const methods = [
      { _tag: "mobile_money", provider: "mtn", phoneNumber: "+2348012345678" },
      { _tag: "mobile_money", provider: "wave", phoneNumber: "+2348012345678" },
      { _tag: "wallet_redirect", provider: "wave" },
      { _tag: "bank_transfer" }
    ] as const
    for (const [index, paymentMethod] of methods.entries()) {
      const id = Schema.decodeUnknownSync(PaymentId)(`pay_01ARZ3NDEKTSV4RRFFQ69G5F${String(index).padStart(2, "0")}`)
      await Effect.runPromise(projectPayment(env.DB, { ...card, id, paymentMethod }))
    }

    const paidBy = async (query: string, key: string = apiKey) => {
      const page = decode(Page, await (await get(`/v1/payments?${query}`, key)).json())
      return page.data.map((payment) => payment.paymentMethod?._tag)
    }
    expect(await paidBy("method=card")).toEqual(["card"])
    expect(await paidBy("method=mtn")).toEqual(["mobile_money"])
    expect(await paidBy("method=wave")).toEqual(["mobile_money"])
    expect(await paidBy("method=wallet_redirect")).toEqual(["wallet_redirect"])
    expect(await paidBy("method=bank_transfer")).toEqual(["bank_transfer"])
    expect(await paidBy("method=mtn&currency=NGN&group=succeeded")).toEqual(["mobile_money"])
    expect(await paidBy("method=mtn&currency=GHS")).toEqual([])
    expect(await paidBy("method=moov")).toEqual([])
    const counts = decode(PaymentCounts, await (await get("/v1/payments/counts?method=mtn")).json())
    expect([counts.all, counts.succeeded]).toEqual([1, 1])
    expect((await get("/v1/payments?method=cash")).status).not.toBe(200)

    const otherKey = `sk_test_${"b".repeat(48)}`
    await seedMerchant(otherMerchantId, otherKey)
    expect(await paidBy("method=card", otherKey)).toEqual([])
  })

  it("shows what was refunded on each payment and lists refunded payments", async () => {
    await addSimulator()
    const Views = Schema.Struct({ data: Schema.Array(PaymentView) })
    const refunded = decode(PaymentIntent, await (await post("/v1/payments", cardPayment("5000"))).json())
    const untouched = decode(PaymentIntent, await (await post("/v1/payments", cardPayment("7000"))).json())
    for (const amount of ["2000", "500"]) {
      const refund = await post("/v1/refunds", { paymentId: refunded.id, amount: { currency: "NGN", amount } })
      expect(refund.status).toBe(201)
    }
    await env.DB.prepare(
      `INSERT INTO refunds (id, merchant_id, intent_id, state, amount_minor, currency, refund_json, created_at, updated_at)
       SELECT 'ref_failed', merchant_id, intent_id, 'failed', '999', currency, refund_json, created_at, updated_at
       FROM refunds LIMIT 1`
    ).run()

    const total = { amount: 2500n, currency: "NGN" }
    const one = decode(PaymentView, await (await get(`/v1/payments/${refunded.id}`)).json())
    expect(one.refunded).toEqual(total)
    const none = decode(PaymentView, await (await get(`/v1/payments/${untouched.id}`)).json())
    expect(none.refunded).toBeUndefined()
    const all = decode(Views, await (await get("/v1/payments")).json()).data
    expect(all.find((payment) => payment.id === refunded.id)?.refunded).toEqual(total)
    expect(all.find((payment) => payment.id === untouched.id)?.refunded).toBeUndefined()
    const group = decode(Views, await (await get("/v1/payments?group=refunded")).json()).data
    expect(group.map((payment) => payment.id)).toEqual([refunded.id])
    expect(decode(PaymentCounts, await (await get("/v1/payments/counts")).json()).refunded).toBe(1)

    const otherKey = `sk_test_${"b".repeat(48)}`
    await seedMerchant(otherMerchantId, otherKey)
    expect(decode(Views, await (await get("/v1/payments?group=refunded", otherKey)).json()).data).toEqual([])
    expect(decode(PaymentCounts, await (await get("/v1/payments/counts", otherKey)).json()).refunded).toBe(0)
    expect((await get(`/v1/payments/${refunded.id}`, otherKey)).status).toBe(404)
  })

  it("finds a payment by the shopper's email in any letter case, only for its merchant", async () => {
    await addSimulator()
    const email = "Oluwadamilare.Adebayo-Ogunleye+orders@adebayo-and-daughters-wholesale.example.ng"
    const byEmail = decode(
      PaymentIntent,
      await (await post("/v1/payments", { ...cardPayment("1234"), metadata: { email } })).json()
    )
    const bySubscriber = decode(
      PaymentIntent,
      await (await post("/v1/payments", {
        ...cardPayment("1234"),
        metadata: { subscriber_email: "Awa_Diop@example.sn" }
      })).json()
    )
    const found = async (q: string, key: string = apiKey): Promise<ReadonlyArray<string>> => {
      const response = await get(`/v1/payments?q=${encodeURIComponent(q)}`, key)
      expect(response.status).toBe(200)
      const ids = decode(Page, await response.json()).data.map((payment) => payment.id)
      const counted = await get(`/v1/payments/counts?q=${encodeURIComponent(q)}`, key)
      expect(decode(PaymentCounts, await counted.json())).toMatchObject({ all: ids.length, succeeded: ids.length })
      return ids
    }

    expect(await found(email.toUpperCase())).toEqual([byEmail.id])
    expect(await found("awa_diop@EXAMPLE.sn")).toEqual([bySubscriber.id])
    expect(await found("awaXdiop")).toEqual([])

    const otherKey = `sk_test_${"b".repeat(48)}`
    await seedMerchant(otherMerchantId, otherKey)
    expect(await found(email, otherKey)).toEqual([])
  })

  it("searches payments by id, description and amount", async () => {
    await addSimulator()
    const created = decode(
      PaymentIntent,
      await (await post("/v1/payments", { ...cardPayment("1234"), description: "Order 7788" })).json()
    )

    const byId = decode(Page, await (await get(`/v1/payments?q=${created.id.slice(0, 12)}`)).json())
    expect(byId.data.map((payment) => payment.id)).toContain(created.id)

    const byDescription = decode(Page, await (await get("/v1/payments?q=7788")).json())
    expect(byDescription.data.map((payment) => payment.id)).toContain(created.id)

    const byAmount = decode(Page, await (await get("/v1/payments?q=12.34")).json())
    expect(byAmount.data.map((payment) => payment.id)).toContain(created.id)

    const none = decode(Page, await (await get("/v1/payments?q=no-such-payment")).json())
    expect(none.data).toEqual([])
  })

  it("searches the event feed by event and refund id", async () => {
    await addSimulator()
    const payment = decode(PaymentIntent, await (await post("/v1/payments", cardPayment())).json())
    const refund = decode(
      Refund,
      await (await post("/v1/refunds", { paymentId: payment.id })).json()
    )

    const feed = decode(EventPage, await (await get("/v1/events?limit=1")).json())
    const eventId = feed.data[0]?.eventId
    expect(eventId).toBeDefined()
    const byEvent = decode(EventPage, await (await get(`/v1/events?q=${eventId ?? ""}`)).json())
    expect(byEvent.data.map((event) => event.eventId)).toContain(eventId)

    const byRefund = decode(EventPage, await (await get(`/v1/events?q=${refund.id}`)).json())
    expect(byRefund.data.some((event) => event._tag === "refund_recorded" && event.refund.id === refund.id)).toBe(
      true
    )
  })

  it("lists the merchant's payments behind a cursor", async () => {
    await addSimulator()
    const first = decode(PaymentIntent, await (await post("/v1/payments", cardPayment("100"))).json())
    const second = decode(PaymentIntent, await (await post("/v1/payments", cardPayment("200"))).json())
    const page = await get("/v1/payments?limit=1")
    expect(page.status).toBe(200)
    const body = decode(Page, await page.json())
    expect(body.data).toHaveLength(1)
    expect(body.data[0]?.id).toBe(second.id)
    expect(body.hasMore).toBe(true)
    expect(body.nextCursor).toBe(second.id)

    const next = await get(`/v1/payments?limit=5&cursor=${second.id}`)
    const nextBody = decode(Page, await next.json())
    expect(nextBody.data.map((entry) => entry.id)).toEqual([first.id])
  })

  it("serves the connected accounts, the routing document and the error taxonomy", async () => {
    const account = await addSimulator()
    const accounts = await get("/v1/connector_accounts")
    expect(accounts.status).toBe(200)
    expect(decode(ConnectorAccountPage, await accounts.json()).data).toEqual([
      { id: account.id, connector: "simulator" }
    ])

    const routing = await get("/v1/routing")
    expect(routing.status).toBe(200)
    expect(decode(RoutingDocument, await routing.json()).maxAttempts).toBe(3)

    const taxonomy = await get("/v1/errors")
    expect(taxonomy.status).toBe(200)
    expect(decode(Taxonomy, await taxonomy.json()).errors).toHaveLength(46)

    const analytics = await get("/v1/analytics/overview")
    expect(analytics.status).toBe(200)
    expect(decode(Analytics, await analytics.json()).payments).toBe(0)
  })

  it("serves an OpenAPI document that contains the payment routes", async () => {
    const response = await SELF.fetch("https://api.zepay.test/openapi.json")
    expect(response.status).toBe(200)
    const document = decode(OpenApi, await response.json())
    expect(document.info.title).toBe("Zepay API")
    expect(Object.keys(document.paths)).toEqual(
      expect.arrayContaining(["/v1/payments", "/v1/payments/{id}", "/v1/payments/{id}/capture"])
    )
  })

  it("refuses an unknown key", async () => {
    const response = await get("/v1/payments", "sk_test_deadbeef")
    await expectErrorBody(response, {
      status: 401,
      type: "Unauthorized",
      code: "unauthorized",
      message: "The API key is missing or invalid.",
      retryable: false
    })
    expect(apiKey.startsWith("sk_test_")).toBe(true)
  })
})
