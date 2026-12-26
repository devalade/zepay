import { WorkflowEntrypoint } from "cloudflare:workers"
import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers"
import { Clock, DateTime, Effect, Option, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { IdGenerator } from "@zepay/domain"
import type { IdGeneratorShape } from "@zepay/domain"
import { FlowParams } from "./payload.ts"
import {
  authorizationWindowMs,
  captureDue,
  sweepLimit,
  syncPendingRefunds,
  voidExpiredAuthorizations
} from "./steps.ts"
import type { CaptureOutcome, RefundSyncOutcome, VoidOutcome } from "./steps.ts"
import { endAfterGrace, runRenewal } from "../subscriptions/renewal.ts"
import type { RenewalOutcome } from "../subscriptions/renewal.ts"
import { readRecoveryPlan, recoverPayment } from "../payments/recovery.ts"
import type { RecoveryOutcome, RecoveryPlan } from "../payments/recovery.ts"
import { reportThrown } from "../telemetry/errors.ts"
import { reporterOf } from "../telemetry/send.ts"
import { reconcileNextBatch } from "../reconciliation/engine.ts"
import type { BatchOutcome } from "../reconciliation/engine.ts"

const defaultRounds = 5
const defaultIntervalSeconds = 300
const maximumReconciliationBatches = 500

/** What a finished run leaves as its instance output. */
export type FlowResult =
  | CaptureOutcome
  | ReadonlyArray<VoidOutcome>
  | ReadonlyArray<RefundSyncOutcome>
  | RenewalOutcome
  | RecoveryOutcome
  | BatchOutcome
  | undefined

/**
 * The three long-running flows. The class only sequences steps; every decision
 * lives in the step functions, which the tests call directly and through this
 * class in the local dev runtime.
 *
 * Steps are retried by the runtime on a thrown error, and every step is written
 * to converge, so a retry of a half-finished sweep repeats no money movement.
 */
export class ZepayWorkflow extends WorkflowEntrypoint<Env, FlowParams> {
  override run(event: Readonly<WorkflowEvent<FlowParams>>, step: WorkflowStep): Promise<FlowResult> {
    const running = this.#flow(event, step)
    // Watched on the side: the runtime still gets the failure and retries.
    void running.catch((error: unknown) => {
      reportThrown(reporterOf(this.env), "workflow", error)
    })
    return running
  }

  async #flow(event: Readonly<WorkflowEvent<FlowParams>>, step: WorkflowStep): Promise<FlowResult> {
    const decoded = Schema.decodeUnknownOption(FlowParams)(event.payload)
    if (Option.isNone(decoded)) {
      await step.do("reject an unknown flow", async () => "payload did not decode")
      return undefined
    }
    const flow = decoded.value
    const env = this.env

    switch (flow.kind) {
      case "delayed_capture": {
        const target = DateTime.toEpochMillis(DateTime.makeUnsafe(flow.captureAt))
        // The runtime refuses a sleep until a time already gone, and a late
        // alarm, a restart or a replayed run all land here with one.
        if (target > (await Effect.runPromise(Clock.currentTimeMillis))) {
          await step.sleepUntil("wait for the capture time", target)
        }
        return await step.do<CaptureOutcome>("capture what the authorization holds", async () =>
          Effect.runPromise(captureDue(env, flow.paymentId))
        )
      }
      case "auto_void": {
        return await step.do<ReadonlyArray<VoidOutcome>>("void expired authorizations", async () =>
          Effect.runPromise(
            voidExpiredAuthorizations(env, {
              windowMs: flow.windowMs ?? authorizationWindowMs,
              limit: sweepLimit
            })
          )
        )
      }
      case "refund_sync": {
        const rounds = flow.rounds ?? defaultRounds
        const intervalSeconds = flow.intervalSeconds ?? defaultIntervalSeconds
        let last: ReadonlyArray<RefundSyncOutcome> = []
        for (let round = 1; round <= rounds; round += 1) {
          last = await step.do<ReadonlyArray<RefundSyncOutcome>>(
            `reconcile pending refunds, pass ${round}`,
            async () => Effect.runPromise(syncPendingRefunds(env, round, sweepLimit))
          )
          if (!last.some((entry) => entry.state === "pending")) {
            return last
          }
          if (round < rounds) {
            await step.sleep(`wait for the PSP, pass ${round}`, `${intervalSeconds} seconds`)
          }
        }
        return last
      }
      case "subscription_renewal": {
        let at = flow.dueAt
        let last: RenewalOutcome | undefined
        for (let pass = 0; pass < 5; pass += 1) {
          const outcome = await step.do<RenewalOutcome>(`renew subscription, pass ${pass}`, async () =>
            Effect.runPromise(runRenewal(env, flow.subscriptionId, at))
          )
          last = outcome
          if (outcome.outcome !== "declined") {
            return outcome
          }
          if (outcome.nextRetryAt !== undefined) {
            const target = Date.parse(outcome.nextRetryAt)
            if (target > (await Effect.runPromise(Clock.currentTimeMillis))) {
              await step.sleepUntil(`wait for renewal retry ${pass}`, target)
            }
            at = outcome.nextRetryAt
            continue
          }
          if (outcome.graceEndsAt === undefined) {
            return outcome
          }
          const grace = Date.parse(outcome.graceEndsAt)
          if (grace > (await Effect.runPromise(Clock.currentTimeMillis))) {
            await step.sleepUntil("wait out the grace period", grace)
          }
          const ended = await step.do<boolean>("end after grace", async () =>
            Effect.runPromise(endAfterGrace(env, flow.subscriptionId, outcome.graceEndsAt ?? at))
          )
          return ended ? { ...outcome, outcome: "ended" } : outcome
        }
        return last
      }
      case "payment_recovery": {
        let last: RecoveryOutcome | undefined
        for (let pass = 0; pass < 6; pass += 1) {
          const plan = await step.do<RecoveryPlan>(`read the recovery plan, pass ${pass}`, async () =>
            Effect.runPromise(readRecoveryPlan(env, flow.paymentId))
          )
          if (plan.state !== "recovering" || plan.nextTryAt === undefined) {
            return last ?? { outcome: "skipped", paymentId: flow.paymentId }
          }
          const nextTryAt = plan.nextTryAt
          const target = Date.parse(nextTryAt)
          if (target > (await Effect.runPromise(Clock.currentTimeMillis))) {
            await step.sleepUntil(`wait for the next recovery try ${pass}`, target)
          }
          last = await step.do<RecoveryOutcome>(`try the recovery payment, pass ${pass}`, async () =>
            Effect.runPromise(recoverPayment(env, flow.paymentId, nextTryAt))
          )
          if (last.outcome !== "waiting") {
            return last
          }
        }
        return last
      }
      case "reconciliation": {
        const ids: IdGeneratorShape = await Effect.runPromise(
          Effect.gen(function* () {
            return yield* IdGenerator
          }).pipe(Effect.provide(IdGenerator.layer))
        )
        let last: BatchOutcome | undefined
        for (let batch = 1; batch <= maximumReconciliationBatches; batch += 1) {
          const outcome = await step.do<BatchOutcome>(`reconcile, batch ${batch}`, async () =>
            Effect.runPromise(
              reconcileNextBatch(env, flow.runId, ids).pipe(Effect.provide(FetchHttpClient.layer))
            )
          )
          last = outcome
          if (outcome.done) {
            return outcome
          }
          if (outcome.retryAfterMs !== undefined) {
            await step.sleep(
              `wait for the provider, batch ${batch}`,
              `${Math.max(1, Math.ceil(outcome.retryAfterMs / 1000))} seconds`
            )
          }
        }
        return last
      }
      default: {
        const unreachable: never = flow
        return unreachable
      }
    }
  }
}
