import { it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { expect } from "vitest"
import {
  ConnectorDeclined,
  connectorErrorSamples,
  declineCodes,
  DomainError,
  errorTaxonomy,
  httpStatus,
  isRetryable,
  isRetryableDecline,
  paymentErrorSamples,
  reconciliationErrorSamples,
  subscriptionErrorSamples,
  toPublicCode
} from "../src/errors/index.ts"
import type { DomainErrorTag, HttpStatus, PublicCode } from "../src/errors/index.ts"

interface ExpectedError {
  readonly code: PublicCode
  readonly status: HttpStatus
  readonly retryable: boolean
}

const expected = {
  ConnectorDeclined: { code: "payment_declined", status: 402, retryable: false },
  ConnectorTimeout: { code: "connector_timeout", status: 504, retryable: true },
  ConnectorUnavailable: { code: "connector_unavailable", status: 503, retryable: true },
  ConnectorRateLimited: { code: "connector_rate_limited", status: 429, retryable: true },
  ConnectorAuthFailed: { code: "connector_auth_failed", status: 502, retryable: false },
  ConnectorInvalidRequest: { code: "connector_invalid_request", status: 502, retryable: false },
  ConnectorUnexpectedResponse: {
    code: "connector_unexpected_response",
    status: 502,
    retryable: true
  },
  InvalidTransition: { code: "invalid_transition", status: 409, retryable: false },
  IdempotencyConflict: { code: "idempotency_conflict", status: 409, retryable: false },
  AmountExceedsCapturable: { code: "amount_exceeds_capturable", status: 422, retryable: false },
  PaymentNotFound: { code: "payment_not_found", status: 404, retryable: false },
  NoEligibleConnector: { code: "no_eligible_connector", status: 422, retryable: false },
  AllConnectorsFailed: { code: "all_connectors_failed", status: 502, retryable: false },
  PaymentBlocked: { code: "payment_blocked", status: 402, retryable: false },
  VaultTokenInvalid: { code: "vault_token_invalid", status: 422, retryable: false },
  MerchantNotFound: { code: "merchant_not_found", status: 404, retryable: false },
  Unauthorized: { code: "unauthorized", status: 401, retryable: false },
  Forbidden: { code: "forbidden", status: 403, retryable: false },
  ConfirmationRequired: { code: "confirmation_required", status: 403, retryable: false },
  ConfirmationCodeInvalid: { code: "confirmation_code_invalid", status: 422, retryable: false },
  ValidationFailed: { code: "validation_failed", status: 422, retryable: false },
  RateLimited: { code: "rate_limited", status: 429, retryable: true },
  ProductNotFound: { code: "product_not_found", status: 404, retryable: false },
  PriceNotFound: { code: "price_not_found", status: 404, retryable: false },
  CurrencyNotOffered: { code: "currency_not_offered", status: 422, retryable: false },
  RatesUnavailable: { code: "rates_unavailable", status: 503, retryable: true },
  ImageTooLarge: { code: "image_too_large", status: 413, retryable: false },
  ImageTypeNotAllowed: { code: "image_type_not_allowed", status: 415, retryable: false },
  SubscriptionNotFound: { code: "subscription_not_found", status: 404, retryable: false },
  InvalidSubscriptionTransition: {
    code: "invalid_subscription_transition",
    status: 409,
    retryable: false
  },
  SubscriptionLinkInvalid: { code: "subscription_link_invalid", status: 401, retryable: false },
  EmailUnavailable: { code: "email_unavailable", status: 503, retryable: true },
  CheckoutSessionNotFound: { code: "checkout_session_not_found", status: 404, retryable: false },
  CheckoutSessionExpired: { code: "checkout_session_expired", status: 410, retryable: false },
  ConnectorAccountInUse: { code: "connector_account_in_use", status: 409, retryable: false },
  CheckoutLinkInvalid: { code: "checkout_link_invalid", status: 404, retryable: false },
  ReconciliationMismatchNotFound: {
    code: "reconciliation_mismatch_not_found",
    status: 404,
    retryable: false
  },
  PayoutNotFound: { code: "payout_not_found", status: 404, retryable: false },
  RecipientNotFound: { code: "recipient_not_found", status: 422, retryable: false },
  InsufficientProviderBalance: {
    code: "insufficient_provider_balance",
    status: 402,
    retryable: false
  },
  PayoutLimitExceeded: { code: "payout_limit_exceeded", status: 422, retryable: false },
  PayoutNotAllowed: { code: "payouts_not_allowed", status: 403, retryable: false },
  PayoutRejected: { code: "payout_rejected", status: 402, retryable: false },
  WebhookEndpointNotFound: { code: "webhook_endpoint_not_found", status: 404, retryable: false },
  WebhookDeliveryNotFound: { code: "webhook_delivery_not_found", status: 404, retryable: false },
  WebhookDeliveryNotReplayable: { code: "webhook_delivery_not_replayable", status: 409, retryable: false }
} as const satisfies Record<DomainErrorTag, ExpectedError>

type MissingTags = Exclude<DomainErrorTag, keyof typeof expected>

const noMissingTags: MissingTags extends never ? true : false = true

it("publishes every error tag exactly once", () => {
  const tags = errorTaxonomy.map((entry) => entry.tag)
  expect(new Set(tags).size).toBe(tags.length)
  expect(tags.length).toBe(Object.keys(expected).length)
  expect(noMissingTags).toBe(true)
})

it("derives the published code, HTTP status and retryable flag for every tag", () => {
  for (const entry of errorTaxonomy) {
    const want = expected[entry.tag]
    expect({ code: entry.code, status: entry.httpStatus, retryable: entry.retryable }).toEqual(want)
  }
})

it("marks a declined connector retryable only for processing errors", () => {
  for (const code of declineCodes) {
    const declined = new ConnectorDeclined({
      declineCode: code,
      rawCode: "05",
      rawMessage: "declined"
    })
    expect(isRetryable(declined)).toBe(isRetryableDecline(code))
  }
  expect(isRetryableDecline("processing_error")).toBe(true)
  expect(declineCodes).toHaveLength(12)
})

it("keeps the three derived functions in agreement with the samples", () => {
  for (const error of Object.values(connectorErrorSamples)) {
    expect(toPublicCode(error)).toBe(expected[error._tag].code)
    expect(httpStatus(error)).toBe(expected[error._tag].status)
    expect(isRetryable(error)).toBe(expected[error._tag].retryable)
  }
  for (const error of Object.values(paymentErrorSamples)) {
    expect(toPublicCode(error)).toBe(expected[error._tag].code)
    expect(httpStatus(error)).toBe(expected[error._tag].status)
    expect(isRetryable(error)).toBe(expected[error._tag].retryable)
  }
  for (const error of Object.values(subscriptionErrorSamples)) {
    expect(toPublicCode(error)).toBe(expected[error._tag].code)
    expect(httpStatus(error)).toBe(expected[error._tag].status)
    expect(isRetryable(error)).toBe(expected[error._tag].retryable)
  }
  for (const error of Object.values(reconciliationErrorSamples)) {
    expect(toPublicCode(error)).toBe(expected[error._tag].code)
    expect(httpStatus(error)).toBe(expected[error._tag].status)
    expect(isRetryable(error)).toBe(expected[error._tag].retryable)
  }
})

it("round trips every error through the closed DomainError schema", () => {
  const all = [
    ...Object.values(connectorErrorSamples),
    ...Object.values(paymentErrorSamples),
    ...Object.values(subscriptionErrorSamples),
    ...Object.values(reconciliationErrorSamples)
  ]
  for (const error of all) {
    const encoded = Schema.encodeSync(DomainError)(error)
    const decoded = Schema.decodeSync(DomainError)(encoded)
    expect(decoded._tag).toBe(error._tag)
    expect(toPublicCode(decoded)).toBe(expected[error._tag].code)
  }
  expect(Option.isNone(Schema.decodeUnknownOption(DomainError)({ _tag: "UnknownError" }))).toBe(
    true
  )
})

it("gives every tag a unique public code", () => {
  const codes = errorTaxonomy.map((entry) => entry.code)
  expect(new Set(codes).size).toBe(codes.length)
})
