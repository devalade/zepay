import { Context, Effect, Layer, Option, Semaphore } from "effect"
import { HttpClient } from "effect/http"
import type { RatesUnavailable } from "@zepay/domain"
import type { RateSnapshot } from "@zepay/core"
import { Bindings } from "../env.ts"
import { fetchRates } from "./fetch.ts"
import { currentRates, writeRates } from "./store.ts"
import { now } from "../time.ts"

export class RatesService extends Context.Service<
  RatesService,
  {
    readonly snapshot: () => Effect.Effect<RateSnapshot, RatesUnavailable>
  }
>()("zepay/api/RatesService") {}

/**
 * A deployment starts with no rates and the hourly cron can be up to an hour
 * away, so a conversion fetches once on demand and stores the result exactly
 * as the cron does. One fetch at a time per isolate; a request that waited
 * behind the guard re-reads the store first, so a rate the cron or another
 * request just stored is served instead of fetched again.
 */
const load = (
  env: Env,
  guard: Semaphore.Semaphore
): Effect.Effect<RateSnapshot, RatesUnavailable, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const stored = yield* currentRates(env, yield* now)
    if (Option.isSome(stored)) {
      return stored.value
    }
    return yield* guard.withPermit(
      Effect.gen(function* () {
        const meanwhile = yield* currentRates(env, yield* now)
        if (Option.isSome(meanwhile)) {
          return meanwhile.value
        }
        const fetched = yield* fetchRates(yield* now)
        yield* writeRates(env, fetched)
        return fetched
      })
    )
  })

export const RatesLive = Layer.effect(
  RatesService,
  Effect.gen(function* () {
    const env = yield* Bindings
    const client = yield* HttpClient.HttpClient
    const guard = yield* Semaphore.make(1)
    return RatesService.of({
      snapshot: () => load(env, guard).pipe(Effect.provideService(HttpClient.HttpClient, client))
    })
  })
)
