import { Cause, Duration, Effect, Option, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import type { Headers } from "effect/http"
import type { HttpClientError } from "effect/http"
import {
  ConnectorAuthFailed,
  ConnectorInvalidRequest,
  ConnectorRateLimited,
  ConnectorTimeout,
  ConnectorUnexpectedResponse,
  ConnectorUnavailable
} from "@zepay/domain"
import type { ConnectorError } from "@zepay/domain"
import { payplusDefaults, payplusLiveBaseUrl } from "./config.ts"
import type { PayplusConfig } from "./config.ts"

export type JsonValue = string | number | boolean | null | JsonObject | ReadonlyArray<JsonValue>
export interface JsonObject {
  readonly [key: string]: JsonValue
}

export interface JsonCall {
  readonly method: "GET" | "POST"
  readonly path: string
  readonly body?: JsonObject
}

export interface RawReply {
  readonly status: number
  readonly text: string
  readonly headers: Headers.Headers
}

export interface PayplusReply<A> {
  readonly body: A
  readonly status: number
  readonly snippet: string
}

const snippetOf = (text: string): string => text.slice(0, 200)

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

const retryAfterMsOf = (headers: Headers.Headers): number => {
  const entry = Object.entries(headers).find(([name]) => name.toLowerCase() === "retry-after")
  if (entry === undefined) {
    return defaultRetryAfterMs
  }
  const seconds = Number.parseInt(entry[1], 10)
  return Number.isNaN(seconds) ? defaultRetryAfterMs : seconds * 1000
}

export const failureOfStatus = (
  status: number,
  text: string,
  headers: Headers.Headers
): ConnectorError => {
  if (status === 401 || status === 403) {
    return new ConnectorAuthFailed()
  }
  if (status === 429) {
    return new ConnectorRateLimited({ retryAfterMs: retryAfterMsOf(headers) })
  }
  if (status === 408) {
    return new ConnectorTimeout()
  }
  if (status === 400 || status === 404 || status === 409 || status === 422) {
    return new ConnectorInvalidRequest({})
  }
  if (status >= 500) {
    return new ConnectorUnavailable({ status })
  }
  return new ConnectorUnexpectedResponse({ status, bodySnippet: snippetOf(text) })
}

export const sendJson = (
  config: PayplusConfig,
  call: JsonCall
): Effect.Effect<RawReply, ConnectorError, HttpClient.HttpClient> => {
  const exchange = Effect.gen(function*() {
    const url = `${config.baseUrl ?? payplusLiveBaseUrl}${call.path}`
    const base = call.method === "POST" ? HttpClientRequest.post(url) : HttpClientRequest.get(url)
    const authenticated = base.pipe(
      HttpClientRequest.setHeader("apikey", config.apiKey),
      HttpClientRequest.bearerToken(config.token),
      HttpClientRequest.acceptJson
    )
    const request =
      call.body === undefined
        ? authenticated
        : yield* HttpClientRequest.bodyJson(call.body)(authenticated).pipe(
          Effect.mapError(
            () => new ConnectorUnexpectedResponse({ status: 0, bodySnippet: "request body could not be encoded" })
          )
        )
    const response = yield* HttpClient.execute(request)
    const text = yield* response.text
    return { status: response.status, text, headers: response.headers }
  })
  return exchange.pipe(
    Effect.timeout(Duration.millis(config.timeoutMs ?? payplusDefaults.timeoutMs)),
    Effect.catchTag("TimeoutError", () => Effect.fail(new ConnectorTimeout())),
    Effect.catchTag("HttpClientError", (error) => Effect.fail(transportFailureOf(error)))
  )
}

export const decodeReply = <A, I>(
  reply: RawReply,
  schema: Schema.Codec<A, I, never, never>
): Effect.Effect<PayplusReply<A>, ConnectorError> =>
  Effect.gen(function*() {
    if (reply.status < 200 || reply.status > 299) {
      return yield* failureOfStatus(reply.status, reply.text, reply.headers)
    }
    const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(schema))(reply.text)
    if (Option.isNone(decoded)) {
      return yield* new ConnectorUnexpectedResponse({ status: reply.status, bodySnippet: snippetOf(reply.text) })
    }
    return { body: decoded.value, status: reply.status, snippet: snippetOf(reply.text) }
  })

export const callPayplus = <A, I>(
  config: PayplusConfig,
  call: JsonCall,
  schema: Schema.Codec<A, I, never, never>
): Effect.Effect<PayplusReply<A>, ConnectorError, HttpClient.HttpClient> =>
  Effect.flatMap(sendJson(config, call), (reply) => decodeReply(reply, schema))

export const unexpectedFrom = (reply: PayplusReply<unknown>): ConnectorUnexpectedResponse =>
  new ConnectorUnexpectedResponse({ status: reply.status, bodySnippet: reply.snippet })
