import type { DeclineCode } from "./connector.ts"
import type { DomainError } from "./union.ts"

export type PublicCode =
  | "payment_declined"
  | "connector_timeout"
  | "connector_unavailable"
  | "connector_rate_limited"
  | "connector_auth_failed"
  | "connector_invalid_request"
  | "connector_unexpected_response"
  | "invalid_transition"
  | "idempotency_conflict"
  | "amount_exceeds_capturable"
  | "payment_not_found"
  | "no_eligible_connector"
  | "all_connectors_failed"
  | "payment_blocked"
  | "vault_token_invalid"
  | "merchant_not_found"
  | "unauthorized"
  | "forbidden"
  | "validation_failed"
  | "rate_limited"
  | "product_not_found"
  | "price_not_found"
  | "currency_not_offered"
  | "rates_unavailable"
  | "image_too_large"
  | "image_type_not_allowed"
  | "subscription_not_found"
  | "invalid_subscription_transition"
  | "subscription_link_invalid"
  | "email_unavailable"
  | "checkout_session_not_found"
  | "checkout_session_expired"
  | "reconciliation_mismatch_not_found"
  | "payout_not_found"
  | "recipient_not_found"
  | "insufficient_provider_balance"
  | "payout_limit_exceeded"
  | "payouts_not_allowed"
  | "payout_rejected"

export type HttpStatus =
  | 400
  | 401
  | 402
  | 403
  | 404
  | 409
  | 410
  | 413
  | 415
  | 422
  | 429
  | 500
  | 502
  | 503
  | 504

const assertNever = (value: never): never => value

export const isRetryableDecline = (code: DeclineCode): boolean => code === "processing_error"

export const isRetryable = (error: DomainError): boolean => {
  switch (error._tag) {
    case "ConnectorDeclined":
      return isRetryableDecline(error.declineCode)
    case "ConnectorTimeout":
    case "ConnectorUnavailable":
    case "ConnectorRateLimited":
    case "ConnectorUnexpectedResponse":
    case "RateLimited":
    case "RatesUnavailable":
    case "EmailUnavailable":
      return true
    case "ConnectorAuthFailed":
    case "ConnectorInvalidRequest":
    case "InvalidTransition":
    case "IdempotencyConflict":
    case "AmountExceedsCapturable":
    case "PaymentNotFound":
    case "NoEligibleConnector":
    case "AllConnectorsFailed":
    case "PaymentBlocked":
    case "VaultTokenInvalid":
    case "MerchantNotFound":
    case "Unauthorized":
    case "Forbidden":
    case "ValidationFailed":
    case "ProductNotFound":
    case "PriceNotFound":
    case "CurrencyNotOffered":
    case "ImageTooLarge":
    case "ImageTypeNotAllowed":
    case "SubscriptionNotFound":
    case "InvalidSubscriptionTransition":
    case "SubscriptionLinkInvalid":
    case "CheckoutSessionNotFound":
    case "CheckoutSessionExpired":
    case "ReconciliationMismatchNotFound":
    case "PayoutNotFound":
    case "RecipientNotFound":
    case "InsufficientProviderBalance":
    case "PayoutLimitExceeded":
    case "PayoutNotAllowed":
    case "PayoutRejected":
      return false
    default:
      return assertNever(error)
  }
}

export const toPublicCode = (error: DomainError): PublicCode => {
  switch (error._tag) {
    case "ConnectorDeclined":
      return "payment_declined"
    case "ConnectorTimeout":
      return "connector_timeout"
    case "ConnectorUnavailable":
      return "connector_unavailable"
    case "ConnectorRateLimited":
      return "connector_rate_limited"
    case "ConnectorAuthFailed":
      return "connector_auth_failed"
    case "ConnectorInvalidRequest":
      return "connector_invalid_request"
    case "ConnectorUnexpectedResponse":
      return "connector_unexpected_response"
    case "InvalidTransition":
      return "invalid_transition"
    case "IdempotencyConflict":
      return "idempotency_conflict"
    case "AmountExceedsCapturable":
      return "amount_exceeds_capturable"
    case "PaymentNotFound":
      return "payment_not_found"
    case "NoEligibleConnector":
      return "no_eligible_connector"
    case "AllConnectorsFailed":
      return "all_connectors_failed"
    case "PaymentBlocked":
      return "payment_blocked"
    case "VaultTokenInvalid":
      return "vault_token_invalid"
    case "MerchantNotFound":
      return "merchant_not_found"
    case "Unauthorized":
      return "unauthorized"
    case "Forbidden":
      return "forbidden"
    case "ValidationFailed":
      return "validation_failed"
    case "RateLimited":
      return "rate_limited"
    case "ProductNotFound":
      return "product_not_found"
    case "PriceNotFound":
      return "price_not_found"
    case "CurrencyNotOffered":
      return "currency_not_offered"
    case "RatesUnavailable":
      return "rates_unavailable"
    case "ImageTooLarge":
      return "image_too_large"
    case "ImageTypeNotAllowed":
      return "image_type_not_allowed"
    case "SubscriptionNotFound":
      return "subscription_not_found"
    case "InvalidSubscriptionTransition":
      return "invalid_subscription_transition"
    case "SubscriptionLinkInvalid":
      return "subscription_link_invalid"
    case "EmailUnavailable":
      return "email_unavailable"
    case "CheckoutSessionNotFound":
      return "checkout_session_not_found"
    case "CheckoutSessionExpired":
      return "checkout_session_expired"
    case "ReconciliationMismatchNotFound":
      return "reconciliation_mismatch_not_found"
    case "PayoutNotFound":
      return "payout_not_found"
    case "RecipientNotFound":
      return "recipient_not_found"
    case "InsufficientProviderBalance":
      return "insufficient_provider_balance"
    case "PayoutLimitExceeded":
      return "payout_limit_exceeded"
    case "PayoutNotAllowed":
      return "payouts_not_allowed"
    case "PayoutRejected":
      return "payout_rejected"
    default:
      return assertNever(error)
  }
}

export const httpStatus = (error: DomainError): HttpStatus => {
  switch (error._tag) {
    case "ConnectorDeclined":
      return 402
    case "ConnectorTimeout":
      return 504
    case "ConnectorUnavailable":
      return 503
    case "ConnectorRateLimited":
      return 429
    case "ConnectorAuthFailed":
      return 502
    case "ConnectorInvalidRequest":
      return 502
    case "ConnectorUnexpectedResponse":
      return 502
    case "InvalidTransition":
      return 409
    case "IdempotencyConflict":
      return 409
    case "AmountExceedsCapturable":
      return 422
    case "PaymentNotFound":
      return 404
    case "NoEligibleConnector":
      return 422
    case "AllConnectorsFailed":
      return 502
    case "PaymentBlocked":
      return 402
    case "VaultTokenInvalid":
      return 422
    case "MerchantNotFound":
      return 404
    case "Unauthorized":
      return 401
    case "Forbidden":
      return 403
    case "ValidationFailed":
      return 422
    case "RateLimited":
      return 429
    case "ProductNotFound":
      return 404
    case "PriceNotFound":
      return 404
    case "CurrencyNotOffered":
      return 422
    case "RatesUnavailable":
      return 503
    case "ImageTooLarge":
      return 413
    case "ImageTypeNotAllowed":
      return 415
    case "SubscriptionNotFound":
      return 404
    case "InvalidSubscriptionTransition":
      return 409
    case "SubscriptionLinkInvalid":
      return 401
    case "EmailUnavailable":
      return 503
    case "CheckoutSessionNotFound":
      return 404
    case "CheckoutSessionExpired":
      return 410
    case "ReconciliationMismatchNotFound":
      return 404
    case "PayoutNotFound":
      return 404
    case "RecipientNotFound":
      return 422
    case "InsufficientProviderBalance":
      return 402
    case "PayoutLimitExceeded":
      return 422
    case "PayoutNotAllowed":
      return 403
    case "PayoutRejected":
      return 402
    default:
      return assertNever(error)
  }
}
