import { Effect } from "effect"
import type { BreakerState, RoutingObservation } from "@zepay/core"
import { encodeObservations, encodePatch } from "./protocol.ts"
import type { RouterStatsStub } from "./protocol.ts"

export const callStats = <A>(label: string, run: () => Promise<A>): Effect.Effect<A> =>
  Effect.tryPromise({ try: run, catch: (cause) => new Error(`${label}: ${String(cause)}`) }).pipe(Effect.orDie)

/** Saves what the attempts taught, and which accounts to leave out for a while. */
export const commitLearned = (
  routerStats: RouterStatsStub,
  observations: ReadonlyArray<RoutingObservation>,
  breakers: ReadonlyMap<string, BreakerState>
): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (observations.length > 0) {
      yield* callStats("router_stats.learn", () => routerStats.learn(encodeObservations(observations)))
    }
    if (breakers.size > 0) {
      yield* callStats("router_stats.commit", () =>
        routerStats.commit(encodePatch({ stats: [], breakers: Object.fromEntries(breakers) }))
      )
    }
  })
