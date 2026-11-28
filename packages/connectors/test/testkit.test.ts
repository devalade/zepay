import { it, expect } from "@effect/vitest"
import { Cause, Effect, Exit } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { makeFixtureLoader } from "../src/testkit/fixtures.ts"
import { makeMockHttpClient } from "../src/testkit/http.ts"

const diesWith = (exit: Exit.Exit<unknown, unknown>): boolean => Exit.isFailure(exit) && Cause.hasDies(exit.cause)

it.effect("returns queued responses in order and records the request", () =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([
      {
        method: "POST",
        url: "https://api.test/charges",
        responses: [
          { status: 200, body: '{"id":"ch_1"}' },
          { status: 402, body: '{"code":"card_declined"}' }
        ]
      }
    ])

    const calls = yield* Effect.gen(function*() {
      const client = yield* HttpClient.HttpClient
      const request = HttpClientRequest.post("https://api.test/charges").pipe(
        HttpClientRequest.bodyText('{"amount":"1000"}')
      )
      const first = yield* client.execute(request)
      const firstBody = yield* first.text
      const second = yield* client.execute(request)
      const secondBody = yield* second.text
      return { first, firstBody, second, secondBody } as const
    }).pipe(Effect.provide(mock.layer))

    expect(calls.first.status).toBe(200)
    expect(calls.firstBody).toBe('{"id":"ch_1"}')
    expect(calls.second.status).toBe(402)
    expect(calls.secondBody).toBe('{"code":"card_declined"}')

    const received = yield* mock.received
    expect(received).toHaveLength(2)
    expect(received[0]?.method).toBe("POST")
    expect(received[0]?.url).toBe("https://api.test/charges")
    expect(received[0]?.body).toBe('{"amount":"1000"}')
  })
)

it.effect("dies instead of hanging when a response queue is exhausted", () =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([{ method: "GET", url: /^https:\/\/api\.test\/ping$/, responses: [] }])
    const exit = yield* Effect.exit(
      Effect.gen(function*() {
        const client = yield* HttpClient.HttpClient
        return yield* client.get("https://api.test/ping")
      }).pipe(Effect.provide(mock.layer))
    )
    expect(diesWith(exit)).toBe(true)
    expect(yield* mock.received).toHaveLength(1)
  })
)

it.effect("dies on a request with no matching route", () =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([
      { method: "GET", url: "https://api.test/known", responses: [{ body: "ok" }] }
    ])
    const exit = yield* Effect.exit(
      Effect.gen(function*() {
        const client = yield* HttpClient.HttpClient
        return yield* client.get("https://api.test/unknown")
      }).pipe(Effect.provide(mock.layer))
    )
    expect(diesWith(exit)).toBe(true)
  })
)

it.effect("reports the responses a route still owes", () =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([
      { method: "GET", url: "https://api.test/known", responses: [{ body: "ok" }, { body: "ok" }] }
    ])
    yield* Effect.gen(function*() {
      const client = yield* HttpClient.HttpClient
      return yield* client.get("https://api.test/known")
    }).pipe(Effect.provide(mock.layer))
    const pending = yield* mock.pending
    expect(pending[0]?.remaining).toBe(1)
  })
)

it.effect("matches a route by regular expression and keeps the resolved URL", () =>
  Effect.gen(function*() {
    const mock = yield* makeMockHttpClient([
      { method: "GET", url: /\/v1\/payments\/[A-Za-z0-9_]+$/, responses: [{ body: "{}" }] }
    ])
    yield* Effect.gen(function*() {
      const client = yield* HttpClient.HttpClient
      return yield* client.get("https://api.test/v1/payments/pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
    }).pipe(Effect.provide(mock.layer))
    const received = yield* mock.received
    expect(received[0]?.url).toBe("https://api.test/v1/payments/pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
  })
)

it.effect("loads fixtures through the injected reader and dies on bad input", () =>
  Effect.gen(function*() {
    const paths: Array<string> = []
    const loader = makeFixtureLoader({
      directory: "/fixtures",
      readFile: (path) => {
        paths.push(path)
        return Promise.resolve(path.endsWith("charge.json") ? '{"id":"ch_1"}' : "not json")
      }
    })

    const value = yield* loader.json("charge.json")
    expect(value).toEqual({ id: "ch_1" })
    expect(paths).toEqual(["/fixtures/charge.json"])

    const exit = yield* Effect.exit(loader.json("broken.json"))
    expect(diesWith(exit)).toBe(true)

    const missing = makeFixtureLoader({
      directory: "/fixtures/",
      readFile: () => Promise.reject(new Error("ENOENT"))
    })
    const missingExit = yield* Effect.exit(missing.text("absent.json"))
    expect(diesWith(missingExit)).toBe(true)
  })
)
