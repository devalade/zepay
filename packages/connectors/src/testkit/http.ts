import { Effect, HashMap, Layer, Option, Ref } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import type { HttpClientRequest, Headers } from "effect/http"

export interface MockResponse {
  readonly status?: number
  readonly headers?: Readonly<Record<string, string>>
  /** Sent verbatim. JSON bodies are the caller's `JSON.stringify` or fixture text. */
  readonly body?: string
}

export interface MockRoute {
  readonly method: string
  /** Matched against the resolved absolute URL: exact string or `RegExp.test`. */
  readonly url: string | RegExp
  /** Answers for this route, consumed in order. */
  readonly responses: ReadonlyArray<MockResponse>
}

export interface RecordedRequest {
  readonly method: string
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

export interface PendingRoute {
  readonly method: string
  readonly url: string
  readonly remaining: number
}

export interface MockHttpClient {
  readonly layer: Layer.Layer<HttpClient.HttpClient>
  readonly received: Effect.Effect<ReadonlyArray<RecordedRequest>>
  readonly pending: Effect.Effect<ReadonlyArray<PendingRoute>>
}

const unreachable = (value: never): never => value

const matchesUrl = (pattern: string | RegExp, target: string): boolean =>
  typeof pattern === "string" ? pattern === target : pattern.test(target)

const bodyTextOf = (request: HttpClientRequest.HttpClientRequest): string => {
  const body = request.body
  switch (body._tag) {
    case "Empty":
      return ""
    case "Raw":
      return typeof body.body === "string" ? body.body : ""
    case "Uint8Array":
      return body.text ?? ""
    case "FormData":
    case "Stream":
      return ""
    default:
      return unreachable(body)
  }
}

const headerRecordOf = (headers: Headers.Headers): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(headers))

const toWebResponse = (response: MockResponse): Response => {
  const status = response.status ?? 200
  const body = response.body ?? ""
  const withoutBody = status === 204 || status === 205 || status === 304
  return new Response(withoutBody ? null : body, { status, headers: { ...response.headers } })
}

/**
 * A queued `HttpClient`. Each route answers with its next response; a request
 * with no matching route, or one past the end of a queue, dies immediately
 * with the request it saw instead of hanging or answering 404.
 */
export const makeMockHttpClient = (routes: ReadonlyArray<MockRoute>): Effect.Effect<MockHttpClient> =>
  Effect.gen(function*() {
    const cursors = yield* Ref.make(HashMap.empty<number, number>())
    const received = yield* Ref.make<ReadonlyArray<RecordedRequest>>([])

    const respond = (request: HttpClientRequest.HttpClientRequest, url: URL) =>
      Effect.gen(function*() {
        const method = request.method
        const target = url.href
        const headers = headerRecordOf(request.headers)
        const body = bodyTextOf(request)
        yield* Ref.update(received, (previous) => [...previous, { method, url: target, headers, body }])

        const index = routes.findIndex((route) => route.method === method && matchesUrl(route.url, target))
        if (index < 0) {
          return yield* Effect.die(new Error(`mock http client: no route for ${method} ${target}`))
        }
        const route = routes[index]
        if (route === undefined) {
          return yield* Effect.die(new Error(`mock http client: route ${index} disappeared`))
        }
        const position = Option.getOrElse(HashMap.get(yield* Ref.get(cursors), index), () => 0)
        const queued = route.responses[position]
        if (queued === undefined) {
          return yield* Effect.die(
            new Error(
              `mock http client: response queue exhausted for ${method} ${target} after ${position} response(s)`
            )
          )
        }
        yield* Ref.update(cursors, HashMap.set(index, position + 1))
        return HttpClientResponse.fromWeb(request, toWebResponse(queued))
      })

    const pending = Effect.gen(function*() {
      const current = yield* Ref.get(cursors)
      return routes.map((route, index) => ({
        method: route.method,
        url: String(route.url),
        remaining: route.responses.length - Option.getOrElse(HashMap.get(current, index), () => 0)
      }))
    })

    return {
      layer: Layer.succeed(HttpClient.HttpClient, HttpClient.make(respond)),
      received: Ref.get(received),
      pending
    }
  })
