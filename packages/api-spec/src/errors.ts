import { Schema } from "effect"
import { HttpApiSchema } from "effect/http-api"
import {
  AttemptId,
  DeclineCode,
  connectorErrorSamples,
  fromMinor,
  httpStatus,
  isRetryable,
  paymentErrorSamples,
  payoutErrorSamples,
  sellingErrorSamples,
  subscriptionErrorSamples,
  emailErrorSamples,
  reconciliationErrorSamples,
  webhookErrorSamples,
  toPublicCode
} from "@zepay/domain"
import type { DomainError, DomainErrorTag, HttpStatus, Money, PublicCode } from "@zepay/domain"

export const ERRORS_DOC_URL = "https://zepay.zecreator.com/docs/errors"

export const docUrl = (code: string): string => `${ERRORS_DOC_URL}#${code}`

export const WireErrorBody = Schema.Struct({
  error: Schema.Struct({
    type: Schema.String,
    code: Schema.String,
    message: Schema.String,
    decline_code: Schema.optionalKey(DeclineCode),
    retryable: Schema.Boolean,
    attempt_id: Schema.optionalKey(AttemptId),
    trace_id: Schema.String,
    doc_url: Schema.String
  })
})

export type WireErrorBody = typeof WireErrorBody.Type

export type WireErrorCase = Schema.Top

type SampleByTag = { readonly [Tag in DomainErrorTag]: Extract<DomainError, { readonly _tag: Tag }> }

const assertNever = (value: never): never => value

const money = (amount: Money): string => `${fromMinor(amount.amount, amount.currency)} ${amount.currency}`

const messageFor = (error: DomainError): string => {
  switch (error._tag) {
    case "ConnectorDeclined":
      return `The payment was declined by the connector (${error.declineCode}).`
    case "ConnectorTimeout":
      return "The connector did not respond in time."
    case "ConnectorUnavailable":
      return `The connector is unavailable (status ${error.status}).`
    case "ConnectorRateLimited":
      return `The connector rate-limited the request, retry after ${error.retryAfterMs}ms.`
    case "ConnectorAuthFailed":
      return "The connector rejected the stored credentials."
    case "ConnectorInvalidRequest":
      return error.field === undefined
        ? "The connector rejected the request."
        : `The connector rejected the request field ${error.field}.`
    case "ConnectorUnexpectedResponse":
      return `The connector returned an unexpected response (status ${error.status}).`
    case "InvalidTransition":
      return `A payment cannot move from ${error.from} to ${error.to}.`
    case "IdempotencyConflict":
      return `The idempotency key ${error.key} was already used with a different request.`
    case "AmountExceedsCapturable":
      return `The requested capture of ${money(error.requested)} exceeds the capturable ${money(error.capturable)}.`
    case "PaymentNotFound":
      return `The payment ${error.paymentId} was not found.`
    case "NoEligibleConnector":
      return "No connector is eligible for this payment."
    case "AllConnectorsFailed":
      return `All ${error.attempts.length} connector attempts failed.`
    case "PaymentBlocked":
      return "The fraud check blocked this payment."
    case "VaultTokenInvalid":
      return "The card token is invalid or expired."
    case "MerchantNotFound":
      return "The merchant account was not found."
    case "Unauthorized":
      return "The API key is missing or invalid."
    case "Forbidden":
      return "The API key cannot perform this action."
    case "ConfirmationRequired":
      return "Confirm with the code sent to the seller's email first."
    case "ConfirmationCodeInvalid":
      return "The code is wrong or has expired."
    case "ValidationFailed":
      return `Validation failed: ${error.issues
        .map((issue) => `${issue.path.length === 0 ? "request" : issue.path.join(".")} ${issue.message}`)
        .join("; ")}.`
    case "RateLimited":
      return "Too many requests, retry later."
    case "ProductNotFound":
      return `The product ${error.productId} was not found.`
    case "PriceNotFound":
      return error.priceId === undefined
        ? "This product has no active price."
        : `The price ${error.priceId} was not found.`
    case "CurrencyNotOffered":
      return `This price is not offered in ${error.currency}.`
    case "RatesUnavailable":
      return "No exchange rate newer than 24 hours is available."
    case "ImageTooLarge":
      return `The image is ${error.bytes} bytes; the limit is ${error.maxBytes} bytes.`
    case "ImageTypeNotAllowed":
      return `Images must be JPEG, PNG or WebP; this one is ${error.kind}.`
    case "SubscriptionNotFound":
      return `The subscription ${error.subscriptionId} was not found.`
    case "InvalidSubscriptionTransition":
      return `A subscription cannot move from ${error.from} to ${error.to}.`
    case "SubscriptionLinkInvalid":
      return "This subscription link is invalid or has expired."
    case "EmailUnavailable":
      return "The email could not be sent."
    case "CheckoutSessionNotFound":
      return `The checkout session ${error.sessionId} was not found.`
    case "CheckoutSessionExpired":
      return `The checkout session ${error.sessionId} has expired.`
    case "ConnectorAccountInUse":
      return "This account has taken payments or payouts, so it stays on record. Turn it off instead."
    case "CheckoutLinkInvalid":
      return "This checkout link is unknown or has expired. Go back to the app and start again."
    case "ReconciliationMismatchNotFound":
      return `The mismatch ${error.mismatchId} was not found.`
    case "PayoutNotFound":
      return `The payout ${error.payoutId} was not found.`
    case "RecipientNotFound":
      return "The recipient's wallet was not found at the provider."
    case "InsufficientProviderBalance":
      return "The provider account does not have enough balance for this payout."
    case "PayoutLimitExceeded":
      return "The payout amount is outside what the provider or the wallet accepts."
    case "PayoutNotAllowed":
      return "Payouts are not allowed on this provider account."
    case "PayoutRejected":
      return `The provider rejected the payout (${error.reason}).`
    case "WebhookEndpointNotFound":
      return `The webhook endpoint ${error.endpointId} was not found.`
    case "WebhookDeliveryNotFound":
      return `The webhook delivery ${error.deliveryId} was not found.`
    case "WebhookDeliveryNotReplayable":
      return `The webhook delivery ${error.deliveryId} already ${error.status}, so it cannot be replayed.`
    default:
      return assertNever(error)
  }
}

const caseFields = <Tag extends DomainErrorTag>(tag: Tag, code: PublicCode, retryable: boolean) => ({
  type: Schema.Literal(tag),
  code: Schema.Literal(code),
  message: Schema.String,
  retryable: Schema.Literal(retryable),
  attempt_id: Schema.optionalKey(AttemptId),
  trace_id: Schema.String,
  doc_url: Schema.String
})

const withDeclineCode = <Tag extends DomainErrorTag>(tag: Tag, code: PublicCode) => ({
  type: Schema.Literal(tag),
  code: Schema.Literal(code),
  message: Schema.String,
  decline_code: Schema.optionalKey(DeclineCode),
  retryable: Schema.Boolean,
  attempt_id: Schema.optionalKey(AttemptId),
  trace_id: Schema.String,
  doc_url: Schema.String
})

const wireErrorCase = <Tag extends DomainErrorTag>(tag: Tag, sample: SampleByTag[Tag]): WireErrorCase => {
  const code = toPublicCode(sample)
  const status = httpStatus(sample)
  const retryable = isRetryable(sample)
  const decorate = <S extends Schema.Top>(schema: S): WireErrorCase =>
    schema.pipe(
      HttpApiSchema.status(status),
      Schema.annotate({ identifier: `${tag}Error`, title: `${tag} (${code})` })
    )
  if (tag === "ConnectorDeclined") {
    return decorate(Schema.Struct({ error: Schema.Struct(withDeclineCode(tag, code)) }))
  }
  return decorate(Schema.Struct({ error: Schema.Struct(caseFields(tag, code, retryable)) }))
}

export const PaymentDeclinedError = wireErrorCase("ConnectorDeclined", connectorErrorSamples.ConnectorDeclined)
export const ConnectorTimeoutError = wireErrorCase("ConnectorTimeout", connectorErrorSamples.ConnectorTimeout)
export const ConnectorUnavailableError = wireErrorCase(
  "ConnectorUnavailable",
  connectorErrorSamples.ConnectorUnavailable
)
export const ConnectorRateLimitedError = wireErrorCase(
  "ConnectorRateLimited",
  connectorErrorSamples.ConnectorRateLimited
)
export const ConnectorAuthFailedError = wireErrorCase("ConnectorAuthFailed", connectorErrorSamples.ConnectorAuthFailed)
export const ConnectorInvalidRequestError = wireErrorCase(
  "ConnectorInvalidRequest",
  connectorErrorSamples.ConnectorInvalidRequest
)
export const ConnectorUnexpectedResponseError = wireErrorCase(
  "ConnectorUnexpectedResponse",
  connectorErrorSamples.ConnectorUnexpectedResponse
)
export const InvalidTransitionError = wireErrorCase("InvalidTransition", paymentErrorSamples.InvalidTransition)
export const IdempotencyConflictError = wireErrorCase(
  "IdempotencyConflict",
  paymentErrorSamples.IdempotencyConflict
)
export const AmountExceedsCapturableError = wireErrorCase(
  "AmountExceedsCapturable",
  paymentErrorSamples.AmountExceedsCapturable
)
export const PaymentNotFoundError = wireErrorCase("PaymentNotFound", paymentErrorSamples.PaymentNotFound)
export const NoEligibleConnectorError = wireErrorCase("NoEligibleConnector", paymentErrorSamples.NoEligibleConnector)
export const AllConnectorsFailedError = wireErrorCase("AllConnectorsFailed", paymentErrorSamples.AllConnectorsFailed)
export const PaymentBlockedError = wireErrorCase("PaymentBlocked", paymentErrorSamples.PaymentBlocked)
export const VaultTokenInvalidError = wireErrorCase("VaultTokenInvalid", paymentErrorSamples.VaultTokenInvalid)
export const MerchantNotFoundError = wireErrorCase("MerchantNotFound", paymentErrorSamples.MerchantNotFound)
export const UnauthorizedError = wireErrorCase("Unauthorized", paymentErrorSamples.Unauthorized)
export const ForbiddenError = wireErrorCase("Forbidden", paymentErrorSamples.Forbidden)
export const ConfirmationRequiredError = wireErrorCase("ConfirmationRequired", paymentErrorSamples.ConfirmationRequired)
export const ConfirmationCodeInvalidError = wireErrorCase(
  "ConfirmationCodeInvalid",
  paymentErrorSamples.ConfirmationCodeInvalid
)
export const ValidationFailedError = wireErrorCase("ValidationFailed", paymentErrorSamples.ValidationFailed)
export const RateLimitedError = wireErrorCase("RateLimited", paymentErrorSamples.RateLimited)
export const ProductNotFoundError = wireErrorCase("ProductNotFound", sellingErrorSamples.ProductNotFound)
export const PriceNotFoundError = wireErrorCase("PriceNotFound", sellingErrorSamples.PriceNotFound)
export const CurrencyNotOfferedError = wireErrorCase(
  "CurrencyNotOffered",
  sellingErrorSamples.CurrencyNotOffered
)
export const RatesUnavailableError = wireErrorCase("RatesUnavailable", sellingErrorSamples.RatesUnavailable)
export const ImageTooLargeError = wireErrorCase("ImageTooLarge", sellingErrorSamples.ImageTooLarge)
export const ImageTypeNotAllowedError = wireErrorCase(
  "ImageTypeNotAllowed",
  sellingErrorSamples.ImageTypeNotAllowed
)
export const SubscriptionNotFoundError = wireErrorCase(
  "SubscriptionNotFound",
  subscriptionErrorSamples.SubscriptionNotFound
)
export const InvalidSubscriptionTransitionError = wireErrorCase(
  "InvalidSubscriptionTransition",
  subscriptionErrorSamples.InvalidSubscriptionTransition
)
export const SubscriptionLinkInvalidError = wireErrorCase(
  "SubscriptionLinkInvalid",
  subscriptionErrorSamples.SubscriptionLinkInvalid
)
export const EmailUnavailableError = wireErrorCase(
  "EmailUnavailable",
  emailErrorSamples.EmailUnavailable
)
export const CheckoutSessionNotFoundError = wireErrorCase(
  "CheckoutSessionNotFound",
  sellingErrorSamples.CheckoutSessionNotFound
)
export const CheckoutSessionExpiredError = wireErrorCase(
  "CheckoutSessionExpired",
  sellingErrorSamples.CheckoutSessionExpired
)
export const ConnectorAccountInUseError = wireErrorCase(
  "ConnectorAccountInUse",
  paymentErrorSamples.ConnectorAccountInUse
)
export const CheckoutLinkInvalidError = wireErrorCase(
  "CheckoutLinkInvalid",
  sellingErrorSamples.CheckoutLinkInvalid
)
export const ReconciliationMismatchNotFoundError = wireErrorCase(
  "ReconciliationMismatchNotFound",
  reconciliationErrorSamples.ReconciliationMismatchNotFound
)
export const PayoutNotFoundError = wireErrorCase("PayoutNotFound", payoutErrorSamples.PayoutNotFound)
export const RecipientNotFoundError = wireErrorCase("RecipientNotFound", payoutErrorSamples.RecipientNotFound)
export const InsufficientProviderBalanceError = wireErrorCase(
  "InsufficientProviderBalance",
  payoutErrorSamples.InsufficientProviderBalance
)
export const PayoutLimitExceededError = wireErrorCase(
  "PayoutLimitExceeded",
  payoutErrorSamples.PayoutLimitExceeded
)
export const PayoutNotAllowedError = wireErrorCase("PayoutNotAllowed", payoutErrorSamples.PayoutNotAllowed)
export const PayoutRejectedError = wireErrorCase("PayoutRejected", payoutErrorSamples.PayoutRejected)
export const WebhookEndpointNotFoundError = wireErrorCase(
  "WebhookEndpointNotFound",
  webhookErrorSamples.WebhookEndpointNotFound
)
export const WebhookDeliveryNotFoundError = wireErrorCase(
  "WebhookDeliveryNotFound",
  webhookErrorSamples.WebhookDeliveryNotFound
)
export const WebhookDeliveryNotReplayableError = wireErrorCase(
  "WebhookDeliveryNotReplayable",
  webhookErrorSamples.WebhookDeliveryNotReplayable
)

export const apiErrorCases = {
  ConnectorDeclined: PaymentDeclinedError,
  ConnectorTimeout: ConnectorTimeoutError,
  ConnectorUnavailable: ConnectorUnavailableError,
  ConnectorRateLimited: ConnectorRateLimitedError,
  ConnectorAuthFailed: ConnectorAuthFailedError,
  ConnectorInvalidRequest: ConnectorInvalidRequestError,
  ConnectorUnexpectedResponse: ConnectorUnexpectedResponseError,
  InvalidTransition: InvalidTransitionError,
  IdempotencyConflict: IdempotencyConflictError,
  AmountExceedsCapturable: AmountExceedsCapturableError,
  PaymentNotFound: PaymentNotFoundError,
  NoEligibleConnector: NoEligibleConnectorError,
  AllConnectorsFailed: AllConnectorsFailedError,
  PaymentBlocked: PaymentBlockedError,
  VaultTokenInvalid: VaultTokenInvalidError,
  MerchantNotFound: MerchantNotFoundError,
  Unauthorized: UnauthorizedError,
  Forbidden: ForbiddenError,
  ConfirmationRequired: ConfirmationRequiredError,
  ConfirmationCodeInvalid: ConfirmationCodeInvalidError,
  ValidationFailed: ValidationFailedError,
  RateLimited: RateLimitedError,
  ProductNotFound: ProductNotFoundError,
  PriceNotFound: PriceNotFoundError,
  CurrencyNotOffered: CurrencyNotOfferedError,
  RatesUnavailable: RatesUnavailableError,
  ImageTooLarge: ImageTooLargeError,
  ImageTypeNotAllowed: ImageTypeNotAllowedError,
  SubscriptionNotFound: SubscriptionNotFoundError,
  InvalidSubscriptionTransition: InvalidSubscriptionTransitionError,
  SubscriptionLinkInvalid: SubscriptionLinkInvalidError,
  EmailUnavailable: EmailUnavailableError,
  CheckoutSessionNotFound: CheckoutSessionNotFoundError,
  CheckoutSessionExpired: CheckoutSessionExpiredError,
  CheckoutLinkInvalid: CheckoutLinkInvalidError,
  ConnectorAccountInUse: ConnectorAccountInUseError,
  ReconciliationMismatchNotFound: ReconciliationMismatchNotFoundError,
  PayoutNotFound: PayoutNotFoundError,
  RecipientNotFound: RecipientNotFoundError,
  InsufficientProviderBalance: InsufficientProviderBalanceError,
  PayoutLimitExceeded: PayoutLimitExceededError,
  PayoutNotAllowed: PayoutNotAllowedError,
  PayoutRejected: PayoutRejectedError,
  WebhookEndpointNotFound: WebhookEndpointNotFoundError,
  WebhookDeliveryNotFound: WebhookDeliveryNotFoundError,
  WebhookDeliveryNotReplayable: WebhookDeliveryNotReplayableError
} satisfies Record<DomainErrorTag, WireErrorCase>

export const apiErrors: ReadonlyArray<WireErrorCase> = Object.values(apiErrorCases)

export const internalErrorCode = "internal_error"

export const InternalError = Schema.Struct({
  error: Schema.Struct({
    type: Schema.Literal("InternalError"),
    code: Schema.Literal(internalErrorCode),
    message: Schema.String,
    retryable: Schema.Literal(false),
    trace_id: Schema.String,
    doc_url: Schema.String
  })
}).pipe(
  HttpApiSchema.status(500),
  Schema.annotate({ identifier: "InternalError", title: `InternalError (${internalErrorCode})` })
)

export const requestErrors: ReadonlyArray<WireErrorCase> = [
  UnauthorizedError,
  ForbiddenError,
  RateLimitedError,
  InternalError
]

export const writeErrors: ReadonlyArray<WireErrorCase> = [ValidationFailedError, ...requestErrors]

export const reconciliationReadErrors: ReadonlyArray<WireErrorCase> = [
  ValidationFailedError,
  ReconciliationMismatchNotFoundError,
  ...requestErrors
]

export const reconciliationWriteErrors: ReadonlyArray<WireErrorCase> = [
  ValidationFailedError,
  ReconciliationMismatchNotFoundError,
  MerchantNotFoundError,
  ...requestErrors
]

export const paymentReadErrors: ReadonlyArray<WireErrorCase> = [
  ValidationFailedError,
  PaymentNotFoundError,
  ...requestErrors
]

/** What asking a provider about keys can answer, besides yes. */
export const connectorCheckErrors: ReadonlyArray<WireErrorCase> = [
  ConnectorTimeoutError,
  ConnectorUnavailableError,
  ConnectorRateLimitedError,
  ConnectorAuthFailedError,
  ConnectorInvalidRequestError,
  ConnectorUnexpectedResponseError
]

export const paymentMutationErrors: ReadonlyArray<WireErrorCase> = [
  ValidationFailedError,
  IdempotencyConflictError,
  InvalidTransitionError,
  AmountExceedsCapturableError,
  PaymentNotFoundError,
  NoEligibleConnectorError,
  AllConnectorsFailedError,
  PaymentBlockedError,
  VaultTokenInvalidError,
  MerchantNotFoundError,
  PaymentDeclinedError,
  ConnectorTimeoutError,
  ConnectorUnavailableError,
  ConnectorRateLimitedError,
  ConnectorAuthFailedError,
  ConnectorInvalidRequestError,
  ConnectorUnexpectedResponseError,
  ...requestErrors
]

export const payoutReadErrors: ReadonlyArray<WireErrorCase> = [
  ValidationFailedError,
  PayoutNotFoundError,
  ...requestErrors
]

export const payoutMutationErrors: ReadonlyArray<WireErrorCase> = [
  ValidationFailedError,
  IdempotencyConflictError,
  PayoutNotFoundError,
  RecipientNotFoundError,
  InsufficientProviderBalanceError,
  PayoutLimitExceededError,
  PayoutNotAllowedError,
  PayoutRejectedError,
  NoEligibleConnectorError,
  ConnectorTimeoutError,
  ConnectorUnavailableError,
  ConnectorRateLimitedError,
  ConnectorAuthFailedError,
  ConnectorInvalidRequestError,
  ConnectorUnexpectedResponseError,
  MerchantNotFoundError,
  ...requestErrors
]

export const webhookReadErrors: ReadonlyArray<WireErrorCase> = [
  ValidationFailedError,
  WebhookEndpointNotFoundError,
  ...requestErrors
]

export const webhookWriteErrors: ReadonlyArray<WireErrorCase> = [
  ValidationFailedError,
  WebhookEndpointNotFoundError,
  WebhookDeliveryNotFoundError,
  WebhookDeliveryNotReplayableError,
  ...requestErrors
]

export const productWriteErrors: ReadonlyArray<WireErrorCase> = [
  ValidationFailedError,
  IdempotencyConflictError,
  ProductNotFoundError,
  PriceNotFoundError,
  ...requestErrors
]

export const productReadErrors: ReadonlyArray<WireErrorCase> = [
  ValidationFailedError,
  ProductNotFoundError,
  PriceNotFoundError,
  ...requestErrors
]

export const productImageErrors: ReadonlyArray<WireErrorCase> = [
  ValidationFailedError,
  ProductNotFoundError,
  ImageTooLargeError,
  ImageTypeNotAllowedError,
  ...requestErrors
]

export const publicQuoteErrors: ReadonlyArray<WireErrorCase> = [
  CheckoutLinkInvalidError,
  ConnectorAccountInUseError,
  ValidationFailedError,
  ProductNotFoundError,
  PriceNotFoundError,
  CurrencyNotOfferedError,
  RatesUnavailableError,
  ...requestErrors
]

export const publicCheckoutErrors: ReadonlyArray<WireErrorCase> = [
  CheckoutLinkInvalidError,
  ConnectorAccountInUseError,
  ValidationFailedError,
  IdempotencyConflictError,
  ProductNotFoundError,
  PriceNotFoundError,
  CurrencyNotOfferedError,
  RatesUnavailableError,
  ...requestErrors
]

export interface WireErrorContext {
  readonly traceId: string
  readonly attemptId?: AttemptId
}

export interface WireErrorResult {
  readonly status: HttpStatus
  readonly body: WireErrorBody
}

interface MutableWireError {
  type: string
  code: string
  message: string
  decline_code?: DeclineCode
  retryable: boolean
  attempt_id?: AttemptId
  trace_id: string
  doc_url: string
}

const wireFailure = (error: DomainError, code: PublicCode, context: WireErrorContext): MutableWireError => {
  const failure: MutableWireError = {
    type: error._tag,
    code,
    message: messageFor(error),
    retryable: isRetryable(error),
    trace_id: context.traceId,
    doc_url: docUrl(code)
  }
  if (error._tag === "ConnectorDeclined") {
    failure.decline_code = error.declineCode
  }
  if (context.attemptId !== undefined) {
    failure.attempt_id = context.attemptId
  }
  return failure
}

export const toWireError = (error: DomainError, context: WireErrorContext): WireErrorResult => {
  const code = toPublicCode(error)
  return {
    status: httpStatus(error),
    body: { error: wireFailure(error, code, context) }
  }
}

export const toInternalError = (traceId: string): WireErrorBody => ({
  error: {
    type: "InternalError",
    code: internalErrorCode,
    message: "An unexpected error occurred.",
    retryable: false,
    trace_id: traceId,
    doc_url: docUrl(internalErrorCode)
  }
})
