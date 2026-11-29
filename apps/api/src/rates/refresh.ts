import { Effect } from "effect"
import type { DateTime } from "effect"
import type { HttpClient } from "effect/http"
import { fetchRates } from "./fetch.ts"
import { writeRates } from "./store.ts"

/**
 * The five-minute sweep also carries the hourly rate fetch: only the run that
 * lands on minute 5 goes to the provider, so one cron serves both jobs and the
 * slow daily archive never competes with it.
 */
export const isRateRefreshRun = (scheduledTime: number): boolean =>
  new Date(scheduledTime).getUTCMinutes() === 5

export const refreshRates = (
  env: Env,
  at: DateTime.Utc
): Effect.Effect<boolean, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const snapshot = yield* fetchRates(at).pipe(
      Effect.catch((error) =>
        Effect.as(Effect.logWarning(`exchange rate refresh skipped: ${error._tag}`), undefined)
      )
    )
    if (snapshot === undefined) {
      return false
    }
    yield* writeRates(env, snapshot)
    return true
  })
