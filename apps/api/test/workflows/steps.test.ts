import { env } from "cloudflare:workers"
import { Effect, Exit, Ref } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { ConnectorDeclined, ConnectorUnavailable } from "@zepay/domain"
import { addSimulator, post, resetData, seed } from "../fixtures.ts"
import {
  authorizationWindowMs,
  captureDue,
  retryTransient,
  syncPendingRefunds,
  voidExpiredAuthorizations
} from "../../src/workflows/steps.ts"
import {
  automaticPayment,
  backdateProjection,
  decodeRefund,
  eventsOf,
  intentOf,
  ledgerNet,
  manualPayment,
  patch,
  refundOf,
  strandRefund
} from "./support.ts"

describe("workflows, delayed capture", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("captures the manual authorization once and reports the later run as a no-op", async () => {
    await addSimulator()
    const payment = await manualPayment()
    expect(payment.state).toBe("requires_capture")

    const first = await Effect.runPromise(captureDue(env, payment.id))
    expect(first).toEqual({ outcome: "captured", state: "succeeded" })
    expect(await ledgerNet("captured")).toBe(-5000n)
    expect(await eventsOf(payment.id)).toEqual([
      "payment_created",
      "payment_confirmed",
      "fraud_checked",
      "attempt_recorded",
      "payment_authorized",
      "payment_captured"
    ])

    const second = await Effect.runPromise(captureDue(env, payment.id))
    expect(second).toEqual({ outcome: "skipped", state: "succeeded" })
    expect((await eventsOf(payment.id)).filter((tag) => tag === "payment_captured")).toHaveLength(1)
    expect(await ledgerNet("captured")).toBe(-5000n)
  })

  it("does not capture a payment that was canceled before the capture time", async () => {
    await addSimulator()
    const payment = await manualPayment()
    const canceled = await post(`/v1/payments/${payment.id}/cancel`, {})
    expect(canceled.status).toBe(200)

    const outcome = await Effect.runPromise(captureDue(env, payment.id))
    expect(outcome).toEqual({ outcome: "skipped", state: "canceled" })
    expect((await eventsOf(payment.id)).filter((tag) => tag === "payment_captured")).toHaveLength(0)
    expect(await ledgerNet("captured")).toBe(0n)
  })
})

describe("workflows, auto-void", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("voids only the authorization past the window and never voids it twice", async () => {
    await addSimulator()
    const stale = await manualPayment("5000")
    const fresh = await manualPayment("7000")
    const automatic = await automaticPayment("1100")
    await backdateProjection(stale.id)

    const outcomes = await Effect.runPromise(
      voidExpiredAuthorizations(env, { windowMs: authorizationWindowMs, limit: 10 })
    )
    expect(outcomes).toEqual([{ paymentId: stale.id, outcome: "voided", state: "canceled" }])
    expect((await intentOf(stale.id)).state).toBe("canceled")
    expect((await intentOf(fresh.id)).state).toBe("requires_capture")
    expect((await intentOf(automatic.id)).state).toBe("succeeded")
    expect((await eventsOf(stale.id)).filter((tag) => tag === "payment_canceled")).toHaveLength(1)

    // A read model that still shows the hold (projection lag) must replay the
    // first answer instead of releasing the authorization a second time.
    await backdateProjection(stale.id)
    await env.DB.prepare("UPDATE payments SET state = 'requires_capture' WHERE id = ?")
      .bind(stale.id)
      .run()
    const replay = await Effect.runPromise(
      voidExpiredAuthorizations(env, { windowMs: authorizationWindowMs, limit: 10 })
    )
    expect(replay).toEqual([{ paymentId: stale.id, outcome: "voided", state: "canceled" }])
    expect((await eventsOf(stale.id)).filter((tag) => tag === "payment_canceled")).toHaveLength(1)
  })
})

describe("workflows, connector retry", () => {
  it("retries a transient PSP failure once and stops at the first decline", async () => {
    const attempts = await Effect.runPromise(Ref.make(0))
    const flaky: Effect.Effect<string, ConnectorUnavailable> = Effect.gen(function* () {
      const count = yield* Ref.updateAndGet(attempts, (value) => value + 1)
      if (count === 1) {
        return yield* new ConnectorUnavailable({ status: 503 })
      }
      return "reached the PSP"
    })
    expect(await Effect.runPromise(retryTransient(flaky))).toBe("reached the PSP")
    expect(await Effect.runPromise(Ref.get(attempts))).toBe(2)

    const refusals = await Effect.runPromise(Ref.make(0))
    const declined: Effect.Effect<string, ConnectorDeclined> = Effect.gen(function* () {
      yield* Ref.update(refusals, (value) => value + 1)
      return yield* new ConnectorDeclined({
        declineCode: "do_not_honor",
        rawCode: "do_not_honor",
        rawMessage: "the issuer refused the refund"
      })
    })
    const exit = await Effect.runPromise(Effect.exit(retryTransient(declined)))
    expect(Exit.isFailure(exit)).toBe(true)
    expect(await Effect.runPromise(Ref.get(refusals))).toBe(1)
  })
})

describe("workflows, refund sync", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("leaves a refund the PSP already settled alone", async () => {
    await addSimulator()
    const payment = await automaticPayment()
    const refunded = await post("/v1/refunds", {
      paymentId: payment.id,
      amount: { currency: "NGN", amount: "2000" }
    })
    expect(refunded.status).toBe(201)
    expect(decodeRefund(await refunded.json()).state).toBe("succeeded")

    const outcomes = await Effect.runPromise(syncPendingRefunds(env, 1, 10))
    expect(outcomes).toEqual([])
  })

  it("settles a pending refund the PSP never confirmed", async () => {
    const { refundId, payment } = await strandRefund()
    expect(refundId.startsWith("ref_")).toBe(true)
    expect((await refundOf(refundId)).state).toBe("pending")

    const outcomes = await Effect.runPromise(syncPendingRefunds(env, 1, 10))
    expect(outcomes).toEqual([{ refundId, state: "succeeded" }])
    expect((await refundOf(refundId)).state).toBe("succeeded")
    expect((await eventsOf(payment.id)).filter((tag) => tag === "refund_recorded")).toHaveLength(2)
    expect(await ledgerNet("refunded")).toBe(-5000n)
  })

  it("keeps a refund pending while the PSP cannot be reached", async () => {
    const { refundId, accountId } = await strandRefund()
    // A new update stamp rebuilds the connector, so `failureRate` applies from
    // here on without touching the cached world the payment lives in.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5)
    })
    const patched = await patch(`/v1/connector_accounts/${accountId}`, {
      credentials: { failureRate: "1" }
    })
    expect(patched.status).toBe(200)

    const outcomes = await Effect.runPromise(syncPendingRefunds(env, 1, 10))
    expect(outcomes).toEqual([{ refundId, state: "pending", error: "ConnectorUnavailable" }])
    expect((await refundOf(refundId)).state).toBe("pending")
  })
})
