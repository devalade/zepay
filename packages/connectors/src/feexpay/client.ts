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
import { feexpayDefaults, feexpayLiveBaseUrl } from "./config.ts"
import type { FeexpayConfig } from "./config.ts"

export type JsonValue = string | number | boolean | null | JsonObject | ReadonlyArray<JsonValue>
export interface JsonObject {
  readonly [key: string]: JsonValue
}

export interface JsonCall {
  readonly method: "GET" | "POST"
  readonly path: string
  readonly body?: JsonObject
  readonly headers?: Readonly<Record<string, string>>
}

export interface RawReply {
  readonly status: number
  readonly text: string
  readonly headers: Headers.Headers
}

export interface FeexpayReply<A> {
  readonly body: A
  readonly status: number
  readonly snippet: string
}

const snippetOf = (text: string): string => text.slice(0, 200)

const defaultRetryAfterMs = 1000

const idempotencyRetryAfterMs = 500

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

const ErrorCodeBody = Schema.Struct({
  code: Schema.optionalKey(Schema.NullOr(Schema.String))
})

const codeOf = (text: string): Option.Option<string> =>
  Option.flatMap(Schema.decodeUnknownOption(Schema.fromJsonString(ErrorCodeBody))(text), (body) =>
    Option.fromNullishOr(body.code)
  )

/**
 * FeexPay answers a validation failure as a 400, a wrong key as a 401, a
 * request already in flight as a 409, and a missing status as a 404. Only the
 * status endpoint may answer 404, and that is not a bad request: it means the
 * provider does not know the reference.
 */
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
  if (status === 409) {
    return Option.getOrElse(codeOf(text), () => "") === "IDEMPOTENCY_IN_PROGRESS"
      ? new ConnectorRateLimited({ retryAfterMs: idempotencyRetryAfterMs })
      : new ConnectorInvalidRequest({})
  }
  if (status === 404) {
    return new ConnectorUnexpectedResponse({ status, bodySnippet: snippetOf(text) })
  }
  if (status === 400 || status === 422) {
    return new ConnectorInvalidRequest({})
  }
  if (status >= 500) {
    return new ConnectorUnavailable({ status })
  }
  return new ConnectorUnexpectedResponse({ status, bodySnippet: snippetOf(text) })
}

export const sendJson = (
  config: FeexpayConfig,
  call: JsonCall
): Effect.Effect<RawReply, ConnectorError, HttpClient.HttpClient> => {
  const exchange = Effect.gen(function*() {
    const url = `${config.baseUrl ?? feexpayLiveBaseUrl}${call.path}`
    const base = call.method === "POST" ? HttpClientRequest.post(url) : HttpClientRequest.get(url)
    const authenticated = base.pipe(HttpClientRequest.bearerToken(config.apiKey), HttpClientRequest.acceptJson)
    const withHeaders = Object.entries(call.headers ?? {}).reduce(
      (request, [name, value]) => HttpClientRequest.setHeader(request, name, value),
      authenticated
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
    Effect.timeout(Duration.millis(config.timeoutMs ?? feexpayDefaults.timeoutMs)),
    Effect.catchTag("TimeoutError", () => Effect.fail(new ConnectorTimeout())),
    Effect.catchTag("HttpClientError", (error) => Effect.fail(transportFailureOf(error)))
  )
}

export const decodeReply = <A, I>(
  reply: RawReply,
  schema: Schema.Codec<A, I, never, never>
): Effect.Effect<FeexpayReply<A>, ConnectorError> =>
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

export const callFeexpay = <A, I>(
  config: FeexpayConfig,
  call: JsonCall,
  schema: Schema.Codec<A, I, never, never>
): Effect.Effect<FeexpayReply<A>, ConnectorError, HttpClient.HttpClient> =>
  Effect.flatMap(sendJson(config, call), (reply) => decodeReply(reply, schema))

export const unexpectedFrom = (reply: FeexpayReply<unknown>): ConnectorUnexpectedResponse =>
  new ConnectorUnexpectedResponse({ status: reply.status, bodySnippet: reply.snippet })
