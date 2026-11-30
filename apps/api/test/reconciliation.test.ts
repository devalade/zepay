import { env } from "cloudflare:workers"
import { Effect, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { beforeEach, describe, expect, it } from "vitest"
import {
  ReconciliationMismatch as ReconciliationMismatchSchema,
  ReconciliationMismatchPage,
  ReconciliationRunsStarted,
  ReconciliationRunPage
} from "@zepay/api-spec"
import { IdGenerator } from "@zepay/domain"
import type { ReconciliationMismatch } from "@zepay/domain"
import { addSimulator, cardPayment, get, merchantId, post, resetData, seed } from "./fixtures.ts"
import { isReconciliationRun, previousDay } from "../src/reconciliation/daily.ts"
import { reconcileNextBatch } from "../src/reconciliation/engine.ts"
import { claimRun, runById } from "../src/db/reconciliation.ts"

const decodeRunsStarted = Schema.decodeUnknownSync(ReconciliationRunsStarted)
const decodeRunPage = Schema.decodeUnknownSync(ReconciliationRunPage)
const decodeMismatchPage = Schema.decodeUnknownSync(ReconciliationMismatchPage)
const decodeMismatch = Schema.decodeUnknownSync(ReconciliationMismatchSchema)
const decodePaymentId = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))

const flows: Workflow = env.FLOWS

const day = (): string => new Date().toISOString().slice(0, 10)

const startRun = async (date: string): Promise<string> => {
  const response = await post("/v1/reconciliation/runs", { date })
  expect(response.status).toBe(202)
  const started = decodeRunsStarted(await response.json())
  const run = started.runs[0]
  expect(run).toBeDefined()
  return run?.id ?? ""
}

const runOf = async (id: string) => {
  const page = decodeRunPage(await (await get("/v1/reconciliation/runs?limit=20")).json())
  const run = page.data.find((candidate) => candidate.id === id)
  expect(run).toBeDefined()
  return run
}

const waitForRun = async (id: string) => {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const run = await runOf(id)
    if (run?.state === "completed" || run?.state === "failed") {
      return run
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50)
    })
  }
  return runOf(id)
}

const waitForFlow = async (params: unknown) => {
  const instance = await flows.create({ id: `reconciliation-${crypto.randomUUID()}`, params })
  for (let attempt = 0; attempt < 200; attempt += 1) {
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

const mismatchesOf = async (run: string): Promise<ReadonlyArray<ReconciliationMismatch>> => {
  const page = decodeMismatchPage(
    await (await get(`/v1/reconciliation/mismatches?run=${run}&limit=50`)).json()
  )
  return page.data
}

const tamperProjection = async (paymentId: string): Promise<void> => {
  await env.DB.prepare(
    "UPDATE payments SET intent_json = json_set(intent_json, '$.state', 'failed', '$.amount.amount', '4000') WHERE id = ?"
  )
    .bind(paymentId)
    .run()
}

const ids = await Effect.runPromise(
  Effect.gen(function* () {
    return yield* IdGenerator
  }).pipe(Effect.provide(IdGenerator.layer))
)

describe("reconciliation", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
  })

  it("finds nothing when every record matches its provider", async () => {
    await addSimulator()
    const created = await post("/v1/payments", cardPayment("5000"))
    expect(created.status).toBe(201)
    await created.json()

    const run = await waitForRun(await startRun(day()))
    expect(run?.state).toBe("completed")
    expect(run?.checked).toBe(1)
    expect(run?.matched).toBe(1)
    expect(run?.mismatches).toBe(0)
    expect(await mismatchesOf(run?.id ?? "")).toEqual([])
  })

  it("reports a status and an amount that differ from the provider", async () => {
    await addSimulator()
    const created = await post("/v1/payments", cardPayment("5000"))
    const payment = decodePaymentId(await created.json())

    await waitForRun(await startRun(day()))

    await tamperProjection(payment.id)

    const run = await waitForRun(await startRun(day()))
    const kinds = (await mismatchesOf(run?.id ?? "")).map((mismatch) => mismatch.kind).sort()
    expect(kinds).toEqual(["amount_differs", "status_differs"])
    const status = (await mismatchesOf(run?.id ?? "")).find((mismatch) => mismatch.kind === "status_differs")
    expect(status?.zepay.status).toBe("failed")
    expect(status?.provider.status).toBe("succeeded")
  })

  it("reports a payment the provider does not know", async () => {
    const account = await addSimulator()
    const created = await post("/v1/payments", cardPayment("5000"))
    const payment = decodePaymentId(await created.json())

    await env.DB.prepare(
      "UPDATE payment_references SET reference = ? WHERE connector_account_id = ? AND payment_id = ?"
    )
      .bind("sim_unknown_reference", account.id, payment.id)
      .run()

    const run = await waitForRun(await startRun(day()))
    const found = await mismatchesOf(run?.id ?? "")
    expect(found.map((mismatch) => mismatch.kind).sort()).toEqual([
      "missing_at_provider",
      "missing_in_zepay"
    ])
    const absent = found.find((mismatch) => mismatch.kind === "missing_at_provider")
    expect(absent?.zepay.status).toBe("succeeded")
    expect(absent?.provider.status).toBeUndefined()
  })

  it("resolves a difference with who and when", async () => {
    const account = await addSimulator()
    const created = await post("/v1/payments", cardPayment("5000"))
    const payment = decodePaymentId(await created.json())
    await env.DB.prepare(
      "UPDATE payment_references SET reference = ? WHERE connector_account_id = ? AND payment_id = ?"
    )
      .bind("sim_unknown_reference", account.id, payment.id)
      .run()

    const run = await waitForRun(await startRun(day()))
    const [found] = await mismatchesOf(run?.id ?? "")
    expect(found).toBeDefined()

    const resolved = await post(`/v1/reconciliation/mismatches/${found?.id ?? ""}/resolve`, {
      note: "The provider settled this payment in the next day's history."
    })
    expect(resolved.status).toBe(200)
    const body = decodeMismatch(await resolved.json())
    expect(body.state).toBe("resolved")
    expect(body.note).toBe("The provider settled this payment in the next day's history.")
    expect(body.resolvedBy).toBe(merchantId)
    expect(body.resolvedAt).toBeDefined()

    const counts = Schema.decodeUnknownSync(
      Schema.Struct({ all: Schema.Int, open: Schema.Int, resolved: Schema.Int })
    )(await (await get(`/v1/reconciliation/mismatches/counts?run=${run?.id ?? ""}`)).json())
    expect(counts).toEqual({ all: 2, open: 1, resolved: 1 })
  })

  it("compares a payout against what the provider says happened", async () => {
    await addSimulator()
    const created = await post("/v1/payouts", {
      amount: { currency: "XOF", amount: "15000" },
      recipient: { phoneNumber: "22997000000", network: "mtn", country: "BJ" }
    })
    expect(created.status).toBe(201)
    const payout = decodePaymentId(await created.json())

    // Zepay now says failed while the simulator still holds a succeeded payout.
    await env.DB.prepare(
      "UPDATE payouts SET state = 'failed', payout_json = json_set(payout_json, '$.state', 'failed') WHERE id = ?"
    )
      .bind(payout.id)
      .run()

    const run = await waitForRun(await startRun(day()))
    const found = await mismatchesOf(run?.id ?? "")
    const difference = found.find((mismatch) => mismatch.subject === "payout")
    expect(difference?.kind).toBe("status_differs")
    expect(difference?.zepay.status).toBe("failed")
    expect(difference?.provider.status).toBe("succeeded")
  })

  it("resumes from the progress a finished step committed", async () => {
    const account = await addSimulator()
    for (const amount of ["1000", "2000", "3000"]) {
      const created = await post("/v1/payments", cardPayment(amount))
      expect(created.status).toBe(201)
    }
    const claimed = await Effect.runPromise(
      claimRun(env.DB, {
        id: await Effect.runPromise(ids.reconciliationRunId()),
        merchantId,
        connectorAccountId: account.id,
        day: day(),
        at: new Date().toISOString()
      })
    )
    expect(claimed).toBeDefined()
    if (claimed === undefined) {
      return
    }

    const first = await Effect.runPromise(
      reconcileNextBatch(env, claimed.id, ids, { batchSize: 1 }).pipe(
        Effect.provide(FetchHttpClient.layer)
      )
    )
    expect(first.done).toBe(false)
    expect(first.checked).toBe(1)

    const status = await waitForFlow({ kind: "reconciliation", runId: claimed.id })
    expect(status.status).toBe("complete")

    const finished = await Effect.runPromise(runById(env.DB, claimed.id))
    expect(finished?.state).toBe("completed")
    expect(finished?.checked).toBe(3)
    expect(finished?.matched).toBe(3)
    expect(finished?.mismatches).toBe(0)

    // A second instance on a finished run reads the committed state and stops.
    const again = await waitForFlow({ kind: "reconciliation", runId: claimed.id })
    expect(again.status).toBe("complete")
    const unchanged = await Effect.runPromise(runById(env.DB, claimed.id))
    expect(unchanged?.checked).toBe(3)
  })

  it("runs the nightly pass for the day that just ended", () => {
    const at = Date.UTC(2026, 10, 28, 3, 0, 0)
    expect(isReconciliationRun(at)).toBe(true)
    expect(isReconciliationRun(Date.UTC(2026, 10, 28, 3, 5, 0))).toBe(false)
    expect(previousDay(at)).toBe("2026-11-27")
  })

  it("refuses a mismatch that belongs to another merchant", async () => {
    const response = await post("/v1/reconciliation/mismatches/rcm_01ARZ3NDEKTSV4RRFFQ69G5FAV/resolve", {
      note: "Not mine"
    }, "sk_test_0123456789abcdef0123456789abcdef0123456789abcdef")
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: { code: "reconciliation_mismatch_not_found" } })
  })
})
