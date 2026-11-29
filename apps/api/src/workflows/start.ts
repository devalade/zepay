import { Effect } from "effect"
import type { FlowParams } from "./payload.ts"

/**
 * The cron fires more often than the bucket, so two runs inside one bucket
 * address the same instance id and the batch reports the duplicate instead of
 * starting a second sweep.
 */
const bucketMs = 5 * 60 * 1000

interface ScheduledFlow {
  readonly id: string
  readonly params: FlowParams
}

export const scheduledFlows = (scheduledAtMs: number): ReadonlyArray<ScheduledFlow> => {
  // The instance id allows letters, digits, `-` and `_` only, so the bucket is
  // its epoch milliseconds rather than an ISO stamp.
  const bucket = Math.floor(scheduledAtMs / bucketMs) * bucketMs
  return [
    { id: `auto-void-${bucket}`, params: { kind: "auto_void" } },
    { id: `refund-sync-${bucket}`, params: { kind: "refund_sync" } }
  ]
}

/**
 * Starts one instance per periodic flow. `createBatch` answers per instance
 * instead of throwing on a duplicate id, which is what makes a re-delivered
 * cron tick harmless.
 */
export const startScheduledFlows = Effect.fn("workflows.startScheduled")(function* (
  env: Env,
  scheduledAtMs: number
): Effect.fn.Return<number> {
  const instances = scheduledFlows(scheduledAtMs)
  const batch = yield* Effect.promise(() =>
    env.FLOWS.createBatch({ instances: instances.map((flow) => ({ id: flow.id, params: flow.params })) })
  )
  if (batch.errors.length > 0) {
    yield* Effect.logWarning(
      `workflow instances were not created: ${batch.errors.map((error) => error.message).join("; ")}`
    )
  }
  return batch.created.length
})
