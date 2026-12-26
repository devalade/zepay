import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { isZepayError } from "../src/public.ts"
import { failureOf, id, json, lost, paymentBody, productBody, refundBody, refusal, zepayWith } from "./support.ts"

/** Runs the waits between tries at once. */
const finished = async <Value>(call: Promise<Value>): Promise<Value> => {
  await Promise.all([call.catch(() => undefined), vi.runAllTimersAsync()])
  return call
}

const never: typeof fetch = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))
  })

describe("errors", () => {
  it("carry the code, the status, the trace ID and what to do", async () => {
    const { zepay } = zepayWith([refusal("payment_not_found", 404)])
    const error = await failureOf(zepay.payments.get(id("pay")))

    expect(isZepayError(error)).toBe(true)
    expect(error).toMatchObject({
      name: "ZepayError",
      code: "payment_not_found",
      status: 404,
      traceId: "trace_1",
      docUrl: "https://zepay.zecreator.com/docs/errors#payment_not_found",
      retryable: false
    })
    expect(error.message).toBe("It did not work. Check the ID, and that the key is for the same mode, test or live.")
  })

  it("say why a bank refused", async () => {
    const { zepay } = zepayWith([refusal("payment_declined", 402, { decline_code: "insufficient_funds" })])
    expect((await failureOf(zepay.payments.refund(id("pay")))).declineCode).toBe("insufficient_funds")
  })

  it("keep the name of a code this version does not know", async () => {
    const { zepay } = zepayWith([refusal("moon_phase", 409)])
    const error = await failureOf(zepay.payments.get(id("pay")))
    expect(error.code).toBe("unexpected_response")
    expect(error.message).toContain("moon_phase")
  })

  it("explain an answer that is not Zepay's", async () => {
    const { zepay } = zepayWith([new Response("<h1>Hello</h1>", { status: 200 })])
    const error = await failureOf(zepay.payments.get(id("pay")))
    expect(error.code).toBe("unexpected_response")
    expect(error.message).toContain("baseUrl")
  })

  it("leave other caught values alone", () => {
    expect(isZepayError(new Error("no"))).toBe(false)
    expect(isZepayError(undefined)).toBe(false)
  })
})

describe("trying again", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("sends the same idempotency key after a lost connection and a 503", async () => {
    const { zepay, sent } = zepayWith([lost, new Response("", { status: 503 }), json(refundBody, 201)])

    await finished(zepay.payments.refund(id("pay")))

    expect(sent).toHaveLength(3)
    expect(sent[0]?.idempotencyKey).toMatch(/^[\da-f-]{36}$/u)
    expect(new Set(sent.map((request) => request.idempotencyKey)).size).toBe(1)
    expect(new Set(sent.map((request) => JSON.stringify(request.body))).size).toBe(1)
  })

  it("uses the caller's key on every try, and a new one for each new call", async () => {
    const own = zepayWith([lost, json(refundBody, 201)])
    await finished(own.zepay.payments.refund(id("pay"), {}, { idempotencyKey: "refund-7" }))
    expect(own.sent.map((request) => request.idempotencyKey)).toEqual(["refund-7", "refund-7"])

    const two = zepayWith([json(refundBody, 201), json(refundBody, 201)])
    await finished(two.zepay.payments.refund(id("pay")))
    await finished(two.zepay.payments.refund(id("pay")))
    expect(two.sent[0]?.idempotencyKey).not.toBe(two.sent[1]?.idempotencyKey)
  })

  it("waits as long as Retry-After asks", async () => {
    const { zepay, sent } = zepayWith([
      json({ error: { code: "rate_limited", message: "Slow.", retryable: true } }, 429, { "retry-after": "7" }),
      json(paymentBody)
    ])
    const call = zepay.payments.get(id("pay"))
    await vi.advanceTimersByTimeAsync(6900)
    expect(sent).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(sent).toHaveLength(2)
    expect((await call).id).toBe(id("pay"))
  })

  it("does not hold the caller when Retry-After is longer than a minute", async () => {
    const { zepay, sent } = zepayWith([new Response("", { status: 429, headers: { "retry-after": "3600" } })])
    const error = await failureOf(finished(zepay.payments.get(id("pay"))))
    expect(error).toMatchObject({ code: "rate_limited", retryable: true })
    expect(sent).toHaveLength(1)
  })

  it("gives up after two more tries", async () => {
    const { zepay, sent } = zepayWith([lost, lost, lost, lost])
    const error = await failureOf(finished(zepay.payments.get(id("pay"))))
    expect(error).toMatchObject({ code: "network_error", retryable: true, cause: lost.lost })
    expect(sent).toHaveLength(3)
  })

  it("never repeats a refusal", async () => {
    for (const [code, status] of [["validation_failed", 422], ["all_connectors_failed", 502]] as const) {
      const { zepay, sent } = zepayWith([refusal(code, status)])
      expect((await failureOf(finished(zepay.payments.refund(id("pay"))))).code).toBe(code)
      expect(sent).toHaveLength(1)
    }
  })

  it("does not risk a second product, which the API would make", async () => {
    const cut = zepayWith([lost])
    const product = { name: "Ledger", price: { amount: 5000, currency: "XOF" } }
    expect((await failureOf(finished(cut.zepay.products.create(product)))).code).toBe("network_error")
    expect(cut.sent).toHaveLength(1)

    const limited = zepayWith([new Response("", { status: 429 }), json(productBody, 201), lost])
    await failureOf(finished(limited.zepay.products.create(product)))
    expect(limited.sent).toHaveLength(3)
  })
})

describe("stopping", () => {
  it("ends a try that takes too long", async () => {
    const { zepay } = zepayWith([], { fetch: never, retries: 0 })
    const error = await failureOf(zepay.payments.get(id("pay"), { timeout: 20 }))
    expect(error).toMatchObject({ code: "timeout", retryable: true })
    expect(error.message).toContain("20 ms")
  })

  it("obeys the caller's signal, before, during and between tries", async () => {
    const { zepay } = zepayWith([], { fetch: never })
    const early = await failureOf(zepay.payments.get(id("pay"), { signal: AbortSignal.abort() }))
    expect(early.code).toBe("aborted")

    const during = new AbortController()
    const call = failureOf(zepay.payments.get(id("pay"), { signal: during.signal }))
    during.abort()
    expect((await call).code).toBe("aborted")

    const between = new AbortController()
    const down = zepayWith([new Response("", { status: 503, headers: { "retry-after": "30" } })])
    const waiting = failureOf(down.zepay.payments.get(id("pay"), { signal: between.signal }))
    setTimeout(() => between.abort(), 10)
    expect((await waiting).code).toBe("aborted")
    expect(down.sent).toHaveLength(1)
  })
})
