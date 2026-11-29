import { Effect } from "effect"
import { toDataPoint } from "./datapoint.ts"
import type { AttemptDatapoint } from "./datapoint.ts"

/**
 * Analytics is a side channel. A datapoint that cannot be written is logged and
 * dropped: it must never fail, retry or delay the payment that produced it.
 */
export const recordOutcome = (
  metrics: AnalyticsEngineDataset,
  point: AttemptDatapoint
): Effect.Effect<void> =>
  Effect.sync(() => metrics.writeDataPoint(toDataPoint(point))).pipe(
    Effect.catchCause((cause) => Effect.logWarning(`analytics datapoint dropped: ${String(cause)}`))
  )
