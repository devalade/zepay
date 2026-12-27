import { Option, Schema } from "effect"
import { HttpClientError } from "effect/http"
import { AttemptId, DeclineCode } from "@zepay/domain"
import { WireErrorBody } from "@zepay/api-spec"

export const apiErrorTags = [
  "ConnectorDeclined",
  "ConnectorTimeout",
  "ConnectorUnavailable",
  "ConnectorRateLimited",
  "ConnectorAuthFailed",
  "ConnectorInvalidRequest",
  "ConnectorUnexpectedResponse",
  "InvalidTransition",
  "IdempotencyConflict",
  "AmountExceedsCapturable",
  "PaymentNotFound",
  "NoEligibleConnector",
  "AllConnectorsFailed",
  "PaymentBlocked",
  "VaultTokenInvalid",
  "MerchantNotFound",
  "Unauthorized",
  "Forbidden",
  "ConfirmationRequired",
  "ConfirmationCodeInvalid",
  "ValidationFailed",
  "RateLimited",
  "ProductNotFound",
  "PriceNotFound",
  "CurrencyNotOffered",
  "RatesUnavailable",
  "ImageTooLarge",
  "ImageTypeNotAllowed",
  "SubscriptionNotFound",
  "InvalidSubscriptionTransition",
  "SubscriptionLinkInvalid",
  "EmailUnavailable",
  "CheckoutSessionNotFound",
  "CheckoutSessionExpired",
  "CheckoutLinkInvalid",
  "ConnectorAccountInUse",
  "ReconciliationMismatchNotFound",
  "PayoutNotFound",
  "RecipientNotFound",
  "InsufficientProviderBalance",
  "PayoutLimitExceeded",
  "PayoutNotAllowed",
  "PayoutRejected",
  "WebhookEndpointNotFound",
  "WebhookDeliveryNotFound",
  "WebhookDeliveryNotReplayable",
  "InternalError"
] as const

export type ApiErrorTag = (typeof apiErrorTags)[number]

export class ApiError extends Schema.TaggedError<ApiError>()("ApiError", {
  type: Schema.Literals(apiErrorTags),
  code: Schema.String,
  message: Schema.String,
  retryable: Schema.Boolean,
  declineCode: Schema.Option(DeclineCode),
  attemptId: Schema.Option(AttemptId),
  traceId: Schema.String,
  docUrl: Schema.String
}) {}

export const requestFailureReasons = ["transport", "encode", "invalid_url", "status", "decode", "schema"] as const

export type RequestFailureReason = (typeof requestFailureReasons)[number]

export class RequestFailed extends Schema.TaggedError<RequestFailed>()("RequestFailed", {
  reason: Schema.Literals(requestFailureReasons),
  message: Schema.String
}) {}

export type ZepayFailure = ApiError | RequestFailed

const wireFailure = Schema.Struct({
  error: Schema.Struct({
    type: Schema.Literals(apiErrorTags),
    code: Schema.String,
    message: Schema.String,
    retryable: Schema.Boolean,
    decline_code: Schema.optionalKey(DeclineCode),
    attempt_id: Schema.optionalKey(AttemptId),
    trace_id: Schema.String,
    doc_url: Schema.String
  })
})

const decodeWireFailure = Schema.decodeUnknownOption(wireFailure)

const decodeWireBody = Schema.decodeUnknownOption(WireErrorBody)

const assertNever = (value: never): never => value

const failureReason = (reason: HttpClientError.HttpClientErrorReason): RequestFailureReason => {
  switch (reason._tag) {
    case "TransportError":
      return "transport"
    case "EncodeError":
      return "encode"
    case "InvalidUrlError":
      return "invalid_url"
    case "StatusCodeError":
      return "status"
    case "DecodeError":
    case "EmptyBodyError":
      return "decode"
    default:
      return assertNever(reason)
  }
}

const apiErrorOf = (failure: typeof wireFailure.Type): ApiError => {
  const { error } = failure
  return new ApiError({
    type: error.type,
    code: error.code,
    message: error.message,
    retryable: error.retryable,
    declineCode: Option.fromUndefinedOr(error.decline_code),
    attemptId: Option.fromUndefinedOr(error.attempt_id),
    traceId: error.trace_id,
    docUrl: error.doc_url
  })
}

const describe = (failure: unknown): string => {
  if (typeof failure === "object" && failure !== null && "message" in failure && typeof failure.message === "string") {
    return failure.message
  }
  return "The request failed with an unexpected value."
}

export const toZepayFailure = (failure: unknown): ZepayFailure => {
  const apiFailure = decodeWireFailure(failure)
  if (Option.isSome(apiFailure)) {
    return apiErrorOf(apiFailure.value)
  }
  if (HttpClientError.isHttpClientError(failure)) {
    return new RequestFailed({ reason: failureReason(failure.reason), message: failure.message })
  }
  const wireBody = decodeWireBody(failure)
  if (Option.isSome(wireBody)) {
    return new RequestFailed({ reason: "schema", message: wireBody.value.error.message })
  }
  return new RequestFailed({ reason: "schema", message: describe(failure) })
}
