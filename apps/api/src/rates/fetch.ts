import { Effect, Option, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { RatesUnavailable } from "@zepay/domain"
import type { Timestamp } from "@zepay/domain"
import type { RateSnapshot } from "@zepay/core"
import { providerResponse, snapshotOfProvider } from "./store.ts"

export const ratesEndpoint = "https://open.er-api.com/v6/latest/USD"

const unavailable = () => new RatesUnavailable()

/**
 * Reads the free USD rate table. Anything other than a success document, a
 * non-200 answer or a body that does not decode is `RatesUnavailable`; the
 * caller keeps the previously stored snapshot untouched.
 */
export const fetchRates = (
  now: Timestamp
): Effect.Effect<RateSnapshot, RatesUnavailable, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient
    const response = yield* client.execute(HttpClientRequest.get(ratesEndpoint)).pipe(
      Effect.mapError(unavailable)
    )
    if (response.status !== 200) {
      return yield* Effect.fail(unavailable())
    }
    const body = yield* response.json.pipe(Effect.mapError(unavailable))
    const provider = yield* Schema.decodeUnknownEffect(providerResponse)(body).pipe(
      Effect.mapError(unavailable)
    )
    const snapshot = snapshotOfProvider(provider, now)
    if (Option.isNone(snapshot)) {
      return yield* Effect.fail(unavailable())
    }
    return snapshot.value
  })
