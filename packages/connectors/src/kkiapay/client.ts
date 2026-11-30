import { Cause, Duration, Effect, Option, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import type { Headers } from "effect/http"
import type { HttpClientError } from "effect/http"
import {
  ConnectorInvalidRequest,
  ConnectorTimeout,
  ConnectorUnexpectedResponse,
  ConnectorUnavailable
} from "@zepay/domain"
import type { ConnectorError } from "@zepay/domain"
import { kkiapayDefaults, kkiapayLiveBaseUrl } from "./config.ts"
import type { KkiapayConfig } from "./config.ts"

export type JsonValue = string | number | boolean | null | JsonObject | ReadonlyArray<JsonValue>
export interface JsonObject {
  readonly [key: string]: JsonValue
}

export interface JsonCall {
  readonly method: "GET" | "POST"
  readonly path: string
  readonly body?: JsonObject
  readonly headers: Readonly<Record<string, string>>
}

export interface RawReply {
  readonly status: number
  readonly text: string
  readonly headers: Headers.Headers
}

export interface KkiapayReply<A> {
  readonly body: A
  readonly status: number
  readonly snippet: string
}

export const snippetOf = (text: string): string => text.slice(0, 200)

const defaultRetryAfterMs = 1000

const unreachable = (value: never): never => value

const transportFailureOf = (error: HttpClientError.HttpClientError): ConnectorError => {
  const reason = error.reason
  switch (reason._tag) {
    case "TransportError":
      return Cause.isTimeoutError(reason.cause)
        ? new ConnectorTimeout()
        : new ConnectorUnavailable({ status: 503 })
    case "EncodeError":
      return new ConnectorInvalidRequest({ field: "body" })
    case "InvalidUrlError":
      return new ConnectorInvalidRequest({ field: "url" })
    case "StatusCodeError":
    case "DecodeError":
    case "EmptyBodyError":
      return new ConnectorUnexpectedResponse({ status: reason.response.status, bodySnippet: snippetOf(error.message) })
    default:
      return unreachable(reason)
  }
}

export const retryAfterMsOf = (headers: Headers.Headers): number => {
  const entry = Object.entries(headers).find(([name]) => name.toLowerCase() === "retry-after")
  if (entry === undefined) {
    return defaultRetryAfterMs
  }
  const seconds = Number.parseInt(entry[1], 10)
  return Number.isNaN(seconds) ? defaultRetryAfterMs : seconds * 1000
}

export const sendJson = (
  config: KkiapayConfig,
  call: JsonCall
): Effect.Effect<RawReply, ConnectorError, HttpClient.HttpClient> => {
  const exchange = Effect.gen(function*() {
    const url = `${config.baseUrl ?? kkiapayLiveBaseUrl}${call.path}`
    const base = call.method === "POST" ? HttpClientRequest.post(url) : HttpClientRequest.get(url)
    const withHeaders = Object.entries(call.headers).reduce(
      (request, [name, value]) => HttpClientRequest.setHeader(request, name, value),
      base
    )
    const request =
      call.body === undefined
        ? withHeaders
        : yield* HttpClientRequest.bodyJson(call.body)(withHeaders).pipe(
          Effect.mapError(
            () => new ConnectorUnexpectedResponse({ status: 0, bodySnippet: "request body could not be encoded" })
          )
        )
    const response = yield* HttpClient.execute(request)
    const text = yield* response.text
    return { status: response.status, text, headers: response.headers }
  })
  return exchange.pipe(
    Effect.timeout(Duration.millis(config.timeoutMs ?? kkiapayDefaults.timeoutMs)),
    Effect.catchTag("TimeoutError", () => Effect.fail(new ConnectorTimeout())),
    Effect.catchTag("HttpClientError", (error) => Effect.fail(transportFailureOf(error)))
  )
}

export const decodeReply = <A, I>(
  reply: RawReply,
  schema: Schema.Codec<A, I, never, never>
): Effect.Effect<KkiapayReply<A>, ConnectorError> =>
  Effect.gen(function*() {
    const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(schema))(reply.text)
    if (Option.isNone(decoded)) {
      return yield* new ConnectorUnexpectedResponse({ status: reply.status, bodySnippet: snippetOf(reply.text) })
    }
    return { body: decoded.value, status: reply.status, snippet: snippetOf(reply.text) }
  })

export const unexpectedFrom = (reply: KkiapayReply<unknown>): ConnectorUnexpectedResponse =>
  new ConnectorUnexpectedResponse({ status: reply.status, bodySnippet: reply.snippet })
