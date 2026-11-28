import { Cause, Duration, Effect } from "effect"
import { HttpClient } from "effect/http"
import type { HttpClientError } from "effect/http"
import type { HttpClientRequest, HttpClientResponse } from "effect/http"
import { ConnectorInvalidRequest, ConnectorTimeout, ConnectorUnavailable, ConnectorUnexpectedResponse } from "@zepay/domain"
import type { ConnectorError } from "@zepay/domain"
import { retryAfterMsOf, snippet } from "./errors.ts"

export interface StripeResponse {
  readonly status: number
  readonly body: string
  readonly retryAfterMs: number
}

const unreachable = (value: never): never => value

/**
 * A timeout Stripe never answers surfaces from the transport as a
 * `TransportError` wrapping a `TimeoutError`; every other transport failure is
 * reported as service-unavailable because there is no HTTP status to carry.
 */
const transportError = (error: HttpClientError.HttpClientError): ConnectorError => {
  const reason = error.reason
  switch (reason._tag) {
    case "TransportError":
      return Cause.isTimeoutError(reason.cause)
        ? new ConnectorTimeout()
        : new ConnectorUnavailable({ status: 503 })
    case "EncodeError":
    case "InvalidUrlError":
      return new ConnectorInvalidRequest({})
    case "StatusCodeError":
    case "DecodeError":
    case "EmptyBodyError":
      return new ConnectorUnexpectedResponse({ status: reason.response.status, bodySnippet: "" })
    default:
      return unreachable(reason)
  }
}

const readText = (
  response: HttpClientResponse.HttpClientResponse
): Effect.Effect<string, ConnectorError, HttpClient.HttpClient> =>
  response.text.pipe(Effect.catchTag("HttpClientError", (error) => Effect.fail(transportError(error))))

/**
 * Sends one request with the adapter's timeout around the whole exchange,
 * including the body read, and normalizes every transport failure. Status
 * handling stays with the caller because only it knows which schema a 2xx body
 * must decode against.
 */
export const requestBody = (
  timeoutMs: number,
  request: HttpClientRequest.HttpClientRequest
): Effect.Effect<StripeResponse, ConnectorError, HttpClient.HttpClient> => {
  const exchange = Effect.gen(function*() {
    const client = yield* HttpClient.HttpClient
    const response = yield* client.execute(request)
    const body = yield* readText(response)
    return {
      status: response.status,
      body,
      retryAfterMs: retryAfterMsOf(response.headers["retry-after"])
    }
  })
  return exchange.pipe(
    Effect.timeout(Duration.millis(timeoutMs)),
    Effect.catchTag("TimeoutError", () => Effect.fail(new ConnectorTimeout())),
    Effect.catchTag("HttpClientError", (error) => Effect.fail(transportError(error)))
  )
}

export const isSuccess = (status: number): boolean => status >= 200 && status < 300

export const unexpectedOf = (response: StripeResponse): ConnectorUnexpectedResponse =>
  new ConnectorUnexpectedResponse({ status: response.status, bodySnippet: snippet(response.body) })
