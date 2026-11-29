import { env } from "cloudflare:workers"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { makeMockHttpClient } from "@zepay/connectors"
import type { MockHttpClient } from "@zepay/connectors"
import { RatesUnavailable } from "@zepay/domain"
import { Bindings } from "../src/env.ts"
import { fetchRates, ratesEndpoint } from "../src/rates/fetch.ts"
import { isRateRefreshRun, refreshRates } from "../src/rates/refresh.ts"
import { RatesLive, RatesService } from "../src/rates/service.ts"
import {
  currentRates,
  maxRateAgeMs,
  providerResponse,
  rateIsFresh,
  ratesKey,
  snapshotOfProvider,
  writeRates
} from "../src/rates/store.ts"
import fixture from "./fixtures/rates.json?raw"

const provider = Schema.decodeUnknownSync(providerResponse)(JSON.parse(fixture))

const now = DateTime.fromDateUnsafe(new Date("2026-11-29T10:05:00.000Z"))
const stale = DateTime.fromDateUnsafe(new Date("2026-11-27T09:00:00.000Z"))

const fetchWith = (body: string, status = 200) =>
  Effect.gen(function* () {
    const mock = yield* makeMockHttpClient([
      { method: "GET", url: ratesEndpoint, responses: [{ status, body }] }
    ])
    return yield* fetchRates(now).pipe(
      Effect.provide(mock.layer),
      Effect.map((snapshot) => ({ ok: true as const, snapshot })),
      Effect.catchTag("RatesUnavailable", () => Effect.succeed({ ok: false as const }))
    )
  })

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM exchange_rates").run()
  await env.CACHE.delete(ratesKey)
})

describe("the provider document", () => {
  it("keeps only the currencies Zepay prices in", () => {
    const snapshot = snapshotOfProvider(provider, now)

    expect(snapshot._tag).toBe("Some")
    if (snapshot._tag === "Some") {
      const currencies = snapshot.value.quotes.map((quote) => quote.currency).sort()
      expect(currencies).toEqual([
        "EUR",
        "GBP",
        "GHS",
        "JPY",
        "KES",
        "KWD",
        "NGN",
        "USD",
        "XAF",
        "XOF",
        "ZAR"
      ])
      expect(snapshot.value.quotes.find((quote) => quote.currency === "NGN")?.perUsd).toBe("1600.5")
    }
  })

  it("refuses a failed result or a base other than USD", () => {
    expect(snapshotOfProvider({ ...provider, result: "error" }, now)._tag).toBe("None")
    expect(snapshotOfProvider({ ...provider, base_code: "EUR" }, now)._tag).toBe("None")
  })
})

describe("fetching the live rates", () => {
  it("reads the recorded provider answer and stamps the fetch time", async () => {
    const result = await Effect.runPromise(fetchWith(fixture))

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.snapshot.asOf).toEqual(now)
      expect(result.snapshot.quotes.find((quote) => quote.currency === "NGN")?.perUsd).toBe("1600.5")
    }
  })

  it("fails with RatesUnavailable on a bad status or a broken body", async () => {
    expect(await Effect.runPromise(fetchWith("{}", 500))).toEqual({ ok: false })
    expect(await Effect.runPromise(fetchWith("not json"))).toEqual({ ok: false })
    expect(await Effect.runPromise(fetchWith(JSON.stringify({ ...provider, result: "error" })))).toEqual({
      ok: false
    })
  })
})

describe("storing and reading rates", () => {
  const base = Option.getOrThrow(snapshotOfProvider(provider, now))

  it("writes KV and a D1 history row, and reads the snapshot back", async () => {
    await Effect.runPromise(writeRates(env, base))

    expect(await env.CACHE.get(ratesKey)).not.toBeNull()
    const row = await env.DB.prepare("SELECT as_of FROM exchange_rates").first<{ as_of: string }>()
    expect(row?.as_of).toBe(DateTime.formatIso(now))

    const read = Option.getOrThrow(await Effect.runPromise(currentRates(env, now)))
    expect(read.quotes.find((quote) => quote.currency === "NGN")?.perUsd).toBe("1600.5")
  })

  it("refuses a rate older than 24 hours", async () => {
    await Effect.runPromise(writeRates(env, { ...base, asOf: stale }))

    expect(rateIsFresh({ ...base, asOf: stale }, now)).toBe(false)
    expect(maxRateAgeMs).toBe(24 * 60 * 60 * 1000)
    expect(Option.isNone(await Effect.runPromise(currentRates(env, now)))).toBe(true)
  })

  it("serves a fresh D1 row when the cache copy is stale", async () => {
    await Effect.runPromise(writeRates(env, base))
    await env.CACHE.put(
      ratesKey,
      JSON.stringify({ base: "USD", asOf: DateTime.formatIso(stale), quotes: [] })
    )

    const read = Option.getOrThrow(await Effect.runPromise(currentRates(env, now)))
    expect(read.asOf).toEqual(now)
  })

  it("has nothing to serve when neither source has a rate", async () => {
    expect(Option.isNone(await Effect.runPromise(currentRates(env, now)))).toBe(true)
  })
})

const serve = <A, E>(
  mock: MockHttpClient,
  effect: Effect.Effect<A, E, RatesService>
): Effect.Effect<A, E> =>
  effect.pipe(
    Effect.provide(RatesLive),
    Effect.provide(Layer.succeed(Bindings, env)),
    Effect.provide(mock.layer)
  )

const fetchOnce = (status: number) =>
  makeMockHttpClient([
    {
      method: "GET",
      url: ratesEndpoint,
      responses: [{ status, body: status === 200 ? fixture : "down" }]
    }
  ])

const rateRowCount = () =>
  env.DB.prepare("SELECT COUNT(*) AS count FROM exchange_rates").first<{ count: number }>()

describe("the rates on demand", () => {
  const stored = Option.getOrThrow(snapshotOfProvider(provider, now))

  const snapshot = Effect.gen(function* () {
    const rates = yield* RatesService
    return yield* rates.snapshot()
  })

  it("fetches once when the store is empty and answers from what it stored", async () => {
    const mock = await Effect.runPromise(fetchOnce(200))

    const answered = await Effect.runPromise(serve(mock, snapshot))

    expect(answered.quotes.find((quote) => quote.currency === "NGN")?.perUsd).toBe("1600.5")
    expect(await Effect.runPromise(mock.received)).toHaveLength(1)
    expect(await env.CACHE.get(ratesKey)).not.toBeNull()
    expect((await rateRowCount())?.count).toBe(1)
  })

  it("serves a fresh store without fetching", async () => {
    const justNow = await Effect.runPromise(DateTime.now)
    await Effect.runPromise(writeRates(env, { ...stored, asOf: justNow }))
    const mock = await Effect.runPromise(makeMockHttpClient([]))

    const answered = await Effect.runPromise(serve(mock, snapshot))

    expect(answered.asOf).toEqual(justNow)
    expect(await Effect.runPromise(mock.received)).toHaveLength(0)
  })

  it("fetches again when the only stored rate is older than 24 hours", async () => {
    const longAgo = DateTime.fromDateUnsafe(new Date(Date.now() - maxRateAgeMs - 60_000))
    await Effect.runPromise(writeRates(env, { ...stored, asOf: longAgo }))
    const mock = await Effect.runPromise(fetchOnce(200))

    const answered = await Effect.runPromise(serve(mock, snapshot))

    expect(await Effect.runPromise(mock.received)).toHaveLength(1)
    expect(DateTime.toEpochMillis(answered.asOf)).toBeGreaterThan(DateTime.toEpochMillis(longAgo))
  })

  it("fetches once for concurrent requests", async () => {
    const mock = await Effect.runPromise(fetchOnce(200))

    const answered = await Effect.runPromise(
      serve(
        mock,
        Effect.all([snapshot, snapshot], { concurrency: "unbounded" })
      )
    )

    expect(answered).toHaveLength(2)
    expect(await Effect.runPromise(mock.received)).toHaveLength(1)
  })

  it("fails with RatesUnavailable when the fetch fails, and stores nothing", async () => {
    const mock = await Effect.runPromise(fetchOnce(503))

    const error = await Effect.runPromise(Effect.flip(serve(mock, snapshot)))

    expect(error).toBeInstanceOf(RatesUnavailable)
    expect(await Effect.runPromise(mock.received)).toHaveLength(1)
    expect(await env.CACHE.get(ratesKey)).toBeNull()
    expect((await rateRowCount())?.count).toBe(0)
  })
})

describe("the hourly refresh run", () => {
  it("only fires the fetch on the five-minute sweep's minute 5", () => {
    expect(isRateRefreshRun(Date.parse("2026-11-29T10:05:00.000Z"))).toBe(true)
    expect(isRateRefreshRun(Date.parse("2026-11-29T10:00:00.000Z"))).toBe(false)
    expect(isRateRefreshRun(Date.parse("2026-11-30T00:10:00.000Z"))).toBe(false)
  })

  it("stores a successful fetch and leaves the store alone when it fails", async () => {
    const good = await Effect.runPromise(
      Effect.gen(function* () {
        const mock = yield* makeMockHttpClient([
          { method: "GET", url: ratesEndpoint, responses: [{ body: fixture }] }
        ])
        return yield* refreshRates(env, now).pipe(Effect.provide(mock.layer))
      })
    )
    expect(good).toBe(true)
    expect(await env.CACHE.get(ratesKey)).not.toBeNull()

    const bad = await Effect.runPromise(
      Effect.gen(function* () {
        const mock = yield* makeMockHttpClient([
          { method: "GET", url: ratesEndpoint, responses: [{ status: 503, body: "down" }] }
        ])
        return yield* refreshRates(env, stale).pipe(Effect.provide(mock.layer))
      })
    )
    expect(bad).toBe(false)
    const rows = await env.DB.prepare("SELECT COUNT(*) AS count FROM exchange_rates").first<{ count: number }>()
    expect(rows?.count).toBe(1)
  })
})
