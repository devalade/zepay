import { env } from "cloudflare:workers"
import { DateTime, Effect, Option, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { makeMockHttpClient } from "@zepay/connectors"
import { RatesUnavailable } from "@zepay/domain"
import { fetchRates, ratesEndpoint } from "../src/rates/fetch.ts"
import { isRateRefreshRun, refreshRates } from "../src/rates/refresh.ts"
import {
  maxRateAgeMs,
  providerResponse,
  rateIsFresh,
  ratesKey,
  readRates,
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

    const read = await Effect.runPromise(readRates(env, now))
    expect(read.quotes.find((quote) => quote.currency === "NGN")?.perUsd).toBe("1600.5")
  })

  it("refuses a rate older than 24 hours", async () => {
    await Effect.runPromise(writeRates(env, { ...base, asOf: stale }))

    expect(rateIsFresh({ ...base, asOf: stale }, now)).toBe(false)
    expect(maxRateAgeMs).toBe(24 * 60 * 60 * 1000)
    const error = await Effect.runPromise(Effect.flip(readRates(env, now)))
    expect(error).toBeInstanceOf(RatesUnavailable)
  })

  it("serves a fresh D1 row when the cache copy is stale", async () => {
    await Effect.runPromise(writeRates(env, base))
    await env.CACHE.put(
      ratesKey,
      JSON.stringify({ base: "USD", asOf: DateTime.formatIso(stale), quotes: [] })
    )

    const read = await Effect.runPromise(readRates(env, now))
    expect(read.asOf).toEqual(now)
  })

  it("fails when neither source has a rate", async () => {
    const error = await Effect.runPromise(Effect.flip(readRates(env, now)))
    expect(error).toBeInstanceOf(RatesUnavailable)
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
