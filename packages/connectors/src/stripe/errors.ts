import { Effect, Option, Schema } from "effect"
import {
  ConnectorAuthFailed,
  ConnectorDeclined,
  ConnectorInvalidRequest,
  ConnectorRateLimited,
  ConnectorUnavailable,
  ConnectorUnexpectedResponse
} from "@zepay/domain"
import type { ConnectorError } from "@zepay/domain"
import { declineCodeOf } from "./declines.ts"
import { StripeErrorEnvelope } from "./schemas.ts"
import type { StripeErrorObject } from "./schemas.ts"

/**
 * Rate limits are retryable regardless, and Stripe does not always send the
 * header, so a missing or unparsable `Retry-After` backs off for a second
 * instead of hammering the API immediately.
 */
export const defaultRetryAfterMs = 1000

export const snippet = (body: string): string => body.slice(0, 200)

/**
 * `Retry-After` is either delta-seconds or an HTTP date. Stripe's documented
 * 429 sends delta-seconds; a date is not worth a `Clock` read here, so it takes
 * the default.
 */
export const retryAfterMsOf = (header: string | null | undefined): number => {
  if (header === null || header === undefined || header.length === 0) {
    return defaultRetryAfterMs
  }
  const seconds = Number(header)
  return Number.isInteger(seconds) && seconds >= 0 ? seconds * 1000 : defaultRetryAfterMs
}

export const declinedOf = (error: StripeErrorObject): ConnectorDeclined =>
  new ConnectorDeclined({
    declineCode: declineCodeOf(error.decline_code ?? error.code),
    rawCode: error.decline_code ?? error.code ?? error.type,
    rawMessage: error.message ?? error.type
  })

export const invalidRequestOf = (param: string | null | undefined): ConnectorInvalidRequest =>
  param === null || param === undefined
    ? new ConnectorInvalidRequest({})
    : new ConnectorInvalidRequest({ field: param })

/**
 * Status beats type where the two disagree: a rejected API key arrives as
 * `invalid_request_error` with HTTP 401, and a 402 is a decline even when
 * Stripe leaves `type` off the body.
 */
export const connectorErrorOf = (
  status: number,
  error: StripeErrorObject,
  retryAfterMs: number,
  missingField: string
): ConnectorError => {
  if (status === 401 || status === 403 || error.type === "authentication_error") {
    return new ConnectorAuthFailed()
  }
  if (status === 429 || error.type === "rate_limit_error") {
    return new ConnectorRateLimited({ retryAfterMs })
  }
  if (status === 402 || error.type === "card_error") {
    return declinedOf(error)
  }
  if (status >= 500 || error.type === "api_error") {
    return new ConnectorUnavailable({ status })
  }
  if (error.type === "idempotency_error") {
    return new ConnectorInvalidRequest({ field: "Idempotency-Key" })
  }
  if (status === 404 || error.code === "resource_missing") {
    return new ConnectorInvalidRequest({ field: missingField })
  }
  if (error.type === "invalid_request_error") {
    return invalidRequestOf(error.param)
  }
  return new ConnectorUnexpectedResponse({ status, bodySnippet: error.message ?? error.type })
}

/**
 * Turns a non-2xx response into its designated `ConnectorError`. A body that is
 * not the documented envelope is still an error, just an unexpected one.
 */
export const apiErrorOf = (
  status: number,
  body: string,
  retryAfterMs: number,
  missingField: string
): Effect.Effect<never, ConnectorError> => {
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(StripeErrorEnvelope))(body)
  return Option.isNone(decoded)
    ? Effect.fail(new ConnectorUnexpectedResponse({ status, bodySnippet: snippet(body) }))
    : Effect.fail(connectorErrorOf(status, decoded.value.error, retryAfterMs, missingField))
}
