import { WorkflowEntrypoint } from "cloudflare:workers"
import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers"
import { Clock, DateTime, Effect, Option, Schema } from "effect"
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

const defaultRounds = 5
const defaultIntervalSeconds = 300

/** What a finished run leaves as its instance output. */
export type FlowResult =
  | CaptureOutcome
  | ReadonlyArray<VoidOutcome>
  | ReadonlyArray<RefundSyncOutcome>
  | RenewalOutcome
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
  override async run(
    event: Readonly<WorkflowEvent<FlowParams>>,
    step: WorkflowStep
  ): Promise<FlowResult> {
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
      default: {
        const unreachable: never = flow
        return unreachable
      }
    }
  }
}
