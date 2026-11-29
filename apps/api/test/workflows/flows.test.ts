import { env } from "cloudflare:workers"
import { Effect, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { addSimulator, cardPayment, post, resetData, seed } from "../fixtures.ts"
import type { FlowParams } from "../../src/workflows/payload.ts"
import { startScheduledFlows } from "../../src/workflows/start.ts"
import { backdateProjection, decodeIntent, eventsOf, refundOf, strandRefund } from "./support.ts"

const VoidSweep = Schema.Array(
  Schema.Struct({
    paymentId: Schema.String,
    outcome: Schema.String,
    state: Schema.optionalKey(Schema.String)
  })
)

const RefundSweep = Schema.Array(
  Schema.Struct({ refundId: Schema.String, state: Schema.String, error: Schema.optionalKey(Schema.String) })
)

const CaptureStep = Schema.Struct({ outcome: Schema.String, state: Schema.String })

// Untyped on purpose: one test feeds a payload that is not a flow, which is the
// boundary the class has to survive.
const flows: Workflow = env.FLOWS

/**
 * Starts an instance and waits for the runtime to finish it. The local dev
 * runtime executes the class for real, so this covers the sequencing path and
 * not a stub: `status()` is the only way to observe an instance's progress.
 */
const finish = async (params: unknown) => {
  const instance = await flows.create({ id: `flow-${crypto.randomUUID()}`, params })
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const status = await instance.status()
    if (status.status === "complete" || status.status === "errored" || status.status === "terminated") {
      return status
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50)
    })
  }
  return instance.status()
}

const runFlow = (params: FlowParams) => finish(params)

describe("workflows, the runtime sequences the steps", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("voids an expired authorization through one auto_void run", async () => {
    await addSimulator()
    const created = await post("/v1/payments", { ...cardPayment(), captureMode: "manual" })
    const payment = decodeIntent(await created.json())
    await backdateProjection(payment.id)

    const status = await runFlow({ kind: "auto_void" })
    expect(status.status).toBe("complete")
    expect(Schema.decodeUnknownSync(VoidSweep)(status.output)).toEqual([
      { paymentId: payment.id, outcome: "voided", state: "canceled" }
    ])
    expect((await eventsOf(payment.id)).filter((tag) => tag === "payment_canceled")).toHaveLength(1)
  })

  it("captures at the scheduled time through one delayed_capture run", async () => {
    await addSimulator()
    const created = await post("/v1/payments", { ...cardPayment(), captureMode: "manual" })
    const payment = decodeIntent(await created.json())

    const status = await runFlow({
      kind: "delayed_capture",
      paymentId: payment.id,
      // The runtime refuses a sleep until a past instant, which is what a late
      // alarm hands a scheduled capture.
      captureAt: "2020-01-01T00:00:00.000Z"
    })
    expect(status.status).toBe("complete")
    expect(Schema.decodeUnknownSync(CaptureStep)(status.output)).toEqual({
      outcome: "captured",
      state: "succeeded"
    })
    expect((await eventsOf(payment.id)).filter((tag) => tag === "payment_captured")).toHaveLength(1)
  })

  it("settles a stranded refund and stops before the next pass", async () => {
    const { refundId } = await strandRefund()

    const status = await runFlow({ kind: "refund_sync", rounds: 3, intervalSeconds: 1 })
    expect(status.status).toBe("complete")
    expect(Schema.decodeUnknownSync(RefundSweep)(status.output)).toEqual([
      { refundId, state: "succeeded" }
    ])
    expect((await refundOf(refundId)).state).toBe("succeeded")
  })

  it("starts one sweep of each kind per five-minute bucket", async () => {
    // A random bucket keeps the fixed instance ids fresh on a re-run of the
    // file against a persisted local storage.
    const scheduledAt = Math.floor(Math.random() * 1_000_000) * 5 * 60_000 + 123_000
    expect(await Effect.runPromise(startScheduledFlows(env, scheduledAt))).toBe(2)

    // The same bucket is the same instance ids, which the batch reports as
    // duplicates instead of starting a second sweep.
    expect(await Effect.runPromise(startScheduledFlows(env, scheduledAt + 60_000))).toBe(0)
    // The next bucket is a new pair.
    expect(await Effect.runPromise(startScheduledFlows(env, scheduledAt + 5 * 60_000))).toBe(2)
  })

  it("finishes without doing anything when the payload is not a flow", async () => {
    const status = await finish({ kind: "not_a_flow" })
    expect(status.status).toBe("complete")
  })
})
