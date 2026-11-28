import { Schema } from "effect"

export const declineCodes = [
  "insufficient_funds",
  "do_not_honor",
  "expired_card",
  "incorrect_cvc",
  "fraud_suspected",
  "authentication_required",
  "card_not_supported",
  "currency_not_supported",
  "limit_exceeded",
  "lost_or_stolen",
  "processing_error",
  "generic_decline"
] as const

export const DeclineCode = Schema.Literals(declineCodes)

export type DeclineCode = typeof DeclineCode.Type

export class ConnectorDeclined extends Schema.TaggedError<ConnectorDeclined>()("ConnectorDeclined", {
  declineCode: DeclineCode,
  rawCode: Schema.String,
  rawMessage: Schema.String
}) {}

export class ConnectorTimeout extends Schema.TaggedError<ConnectorTimeout>()("ConnectorTimeout", {}) {}

export class ConnectorUnavailable extends Schema.TaggedError<ConnectorUnavailable>()(
  "ConnectorUnavailable",
  { status: Schema.Int }
) {}

export class ConnectorRateLimited extends Schema.TaggedError<ConnectorRateLimited>()(
  "ConnectorRateLimited",
  { retryAfterMs: Schema.Int }
) {}

export class ConnectorAuthFailed extends Schema.TaggedError<ConnectorAuthFailed>()(
  "ConnectorAuthFailed",
  {}
) {}

export class ConnectorInvalidRequest extends Schema.TaggedError<ConnectorInvalidRequest>()(
  "ConnectorInvalidRequest",
  { field: Schema.optionalKey(Schema.String) }
) {}

export class ConnectorUnexpectedResponse extends Schema.TaggedError<ConnectorUnexpectedResponse>()(
  "ConnectorUnexpectedResponse",
  { status: Schema.Int, bodySnippet: Schema.String }
) {}

export const ConnectorError = Schema.Union([
  ConnectorDeclined,
  ConnectorTimeout,
  ConnectorUnavailable,
  ConnectorRateLimited,
  ConnectorAuthFailed,
  ConnectorInvalidRequest,
  ConnectorUnexpectedResponse
])

export type ConnectorError = typeof ConnectorError.Type
