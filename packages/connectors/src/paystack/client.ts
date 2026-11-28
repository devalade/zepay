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
import { paystackBaseUrl, paystackDefaults } from "./config.ts"
import type { PaystackConfig } from "./config.ts"
import { declinedFrom } from "./codes.ts"
import { ErrorResponse } from "./schemas.ts"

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

export interface PaystackReply<A> {
  readonly body: A
  readonly status: number
  /** The first 200 characters of the raw body, for `ConnectorUnexpectedResponse` when the shape after decoding is still wrong. */
  readonly snippet: string
}

const snippetOf = (text: string): string => text.slice(0, 200)

const defaultRetryAfterMs = 1000

const unreachable = (value: never): never => value

/**
 * A refused or reset connection is Paystack being unreachable, not slow. Only a
 * timeout raised by the transport itself is `ConnectorTimeout`; the adapter's
 * own elapsed deadline is taken by the timeout around the exchange.
 */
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

const errorEnvelopeOf = (text: string): Option.Option<ErrorResponse> =>
  Schema.decodeUnknownOption(Schema.fromJsonString(ErrorResponse))(text)

const rawCodeOf = (envelope: ErrorResponse): string =>
  envelope.data?.gateway_response_code ?? envelope.data?.gateway_response ?? ""

const retryAfterMsOf = (headers: Headers.Headers): number => {
  const entry = Object.entries(headers).find(([name]) => name.toLowerCase() === "retry-after")
  if (entry === undefined) {
    return defaultRetryAfterMs
  }
  const seconds = Number.parseInt(entry[1], 10)
  return Number.isNaN(seconds) ? defaultRetryAfterMs : seconds * 1000
}

/**
 * Every non-2xx answer lands on one tag: credentials are a `ConnectorAuthFailed`,
 * a named decline is a `ConnectorDeclined`, a rejected parameter is a
 * `ConnectorInvalidRequest`, overload a `ConnectorRateLimited`, and an outage,
 * including a gateway 504, a `ConnectorUnavailable`. Only a 408, which reports
 * that the request itself ran out of time, is a `ConnectorTimeout`.
 */
const failureOf = (status: number, text: string, headers: Headers.Headers): ConnectorError => {
  const envelope = errorEnvelopeOf(text)
  const rawCode = Option.match(envelope, { onNone: () => "", onSome: rawCodeOf })
  const message = Option.match(envelope, {
    onNone: () => "",
    onSome: (value) => value.message ?? value.data?.gateway_response ?? ""
  })

  if (status === 401 || status === 403) {
    return new ConnectorAuthFailed()
  }
  if (status === 429) {
    return new ConnectorRateLimited({ retryAfterMs: retryAfterMsOf(headers) })
  }
  if (status === 408) {
    return new ConnectorTimeout()
  }
  if (status === 402) {
    return declinedFrom(rawCode.length > 0 ? rawCode : message, message)
  }
  if (status === 400 || status === 404 || status === 409 || status === 422) {
    return rawCode.length > 0 ? declinedFrom(rawCode, message) : new ConnectorInvalidRequest({})
  }
  if (status >= 500) {
    return new ConnectorUnavailable({ status })
  }
  return new ConnectorUnexpectedResponse({ status, bodySnippet: snippetOf(text) })
}

/** One authenticated call. A transport failure or an elapsed deadline maps to a `ConnectorError`; the HTTP status is left to `decodeReply`. */
export const sendJson = (
  config: PaystackConfig,
  call: JsonCall
): Effect.Effect<RawReply, ConnectorError, HttpClient.HttpClient> => {
  const exchange = Effect.gen(function*() {
    const url = `${config.baseUrl ?? paystackBaseUrl}${call.path}`
    const base = call.method === "POST" ? HttpClientRequest.post(url) : HttpClientRequest.get(url)
    const authenticated = base.pipe(HttpClientRequest.bearerToken(config.secretKey), HttpClientRequest.acceptJson)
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
    Effect.timeout(Duration.millis(config.timeoutMs ?? paystackDefaults.timeoutMs)),
    Effect.catchTag("TimeoutError", () => Effect.fail(new ConnectorTimeout())),
    Effect.catchTag("HttpClientError", (error) => Effect.fail(transportFailureOf(error)))
  )
}

export const decodeReply = <A, I>(
  reply: RawReply,
  schema: Schema.Codec<A, I, never, never>
): Effect.Effect<PaystackReply<A>, ConnectorError> =>
  Effect.gen(function*() {
    if (reply.status < 200 || reply.status > 299) {
      return yield* failureOf(reply.status, reply.text, reply.headers)
    }
    const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(schema))(reply.text)
    if (Option.isNone(decoded)) {
      return yield* new ConnectorUnexpectedResponse({ status: reply.status, bodySnippet: snippetOf(reply.text) })
    }
    return { body: decoded.value, status: reply.status, snippet: snippetOf(reply.text) }
  })

export const callPaystack = <A, I>(
  config: PaystackConfig,
  call: JsonCall,
  schema: Schema.Codec<A, I, never, never>
): Effect.Effect<PaystackReply<A>, ConnectorError, HttpClient.HttpClient> =>
  Effect.flatMap(sendJson(config, call), (reply) => decodeReply(reply, schema))

export const unexpectedFrom = (reply: PaystackReply<unknown>): ConnectorUnexpectedResponse =>
  new ConnectorUnexpectedResponse({ status: reply.status, bodySnippet: reply.snippet })

const duplicateReferenceFragments: ReadonlyArray<string> = [
  "duplicatetransactionreference",
  "duplicatereference",
  "referenceduplicate"
]

/**
 * Paystack refuses a reused charge reference with a 400 rather than replaying the
 * original charge. The attempt key is the reference, so a retried authorize lands
 * here and the caller can read the original charge back instead of failing.
 */
export const isDuplicateReference = (reply: RawReply): boolean => {
  if (reply.status !== 400 && reply.status !== 409) {
    return false
  }
  const envelope = errorEnvelopeOf(reply.text)
  const message = Option.match(envelope, { onNone: () => "", onSome: (value) => value.message ?? "" })
  const key = message.toLowerCase().replaceAll(/[^a-z0-9]/g, "")
  return duplicateReferenceFragments.some((fragment) => key.includes(fragment))
}
