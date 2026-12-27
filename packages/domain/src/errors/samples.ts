import { Schema } from "effect"
import { ConnectorAccountId, PaymentId, PriceId, ProductId, ReconciliationMismatchId, SubscriptionId, CheckoutSessionId, PayoutId } from "../ids.ts"
import { makeMoney } from "../money.ts"
import {
  ConnectorAuthFailed,
  ConnectorDeclined,
  ConnectorInvalidRequest,
  ConnectorRateLimited,
  ConnectorTimeout,
  ConnectorUnavailable,
  ConnectorUnexpectedResponse
} from "./connector.ts"
import type { ConnectorError } from "./connector.ts"
import { httpStatus, isRetryable, toPublicCode } from "./derive.ts"
import type { HttpStatus, PublicCode } from "./derive.ts"
import { EmailUnavailable } from "./email.ts"
import type { EmailError } from "./email.ts"
import { ReconciliationMismatchNotFound } from "./reconciliation.ts"
import type { ReconciliationError } from "./reconciliation.ts"
import {
  AllConnectorsFailed,
  AmountExceedsCapturable,
  ConfirmationCodeInvalid,
  ConfirmationRequired,
  Forbidden,
  IdempotencyConflict,
  InvalidTransition,
  MerchantNotFound,
  NoEligibleConnector,
  PaymentBlocked,
  PaymentNotFound,
  RateLimited,
  Unauthorized,
  ValidationFailed,
  VaultTokenInvalid,
  ConnectorAccountInUse
} from "./payment.ts"
import type { PaymentError } from "./payment.ts"
import {
  InsufficientProviderBalance,
  PayoutLimitExceeded,
  PayoutNotAllowed,
  PayoutNotFound,
  PayoutRejected,
  RecipientNotFound
} from "./payout.ts"
import type { PayoutError } from "./payout.ts"
import { CurrencyNotOffered, ImageTooLarge, ImageTypeNotAllowed, PriceNotFound, ProductNotFound, RatesUnavailable, CheckoutSessionNotFound, CheckoutSessionExpired, CheckoutLinkInvalid } from "./selling.ts"
import type { SellingError } from "./selling.ts"
import {
  InvalidSubscriptionTransition,
  SubscriptionLinkInvalid,
  SubscriptionNotFound
} from "./subscription.ts"
import type { SubscriptionError } from "./subscription.ts"
import { WebhookDeliveryNotFound, WebhookDeliveryNotReplayable, WebhookEndpointNotFound } from "./webhook.ts"
import type { WebhookError } from "./webhook.ts"
import type { DomainError, DomainErrorTag } from "./union.ts"

export const connectorErrorSamples = {
  ConnectorDeclined: new ConnectorDeclined({
    declineCode: "generic_decline",
    rawCode: "05",
    rawMessage: "Do not honor"
  }),
  ConnectorTimeout: new ConnectorTimeout({}),
  ConnectorUnavailable: new ConnectorUnavailable({ status: 503 }),
  ConnectorRateLimited: new ConnectorRateLimited({ retryAfterMs: 1000 }),
  ConnectorAuthFailed: new ConnectorAuthFailed({}),
  ConnectorInvalidRequest: new ConnectorInvalidRequest({ field: "amount" }),
  ConnectorUnexpectedResponse: new ConnectorUnexpectedResponse({
    status: 502,
    bodySnippet: "<html>Bad gateway</html>"
  })
} satisfies Record<ConnectorError["_tag"], ConnectorError>

const samplePaymentId = Schema.decodeSync(PaymentId)("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const sampleConnectorAccountId = Schema.decodeSync(ConnectorAccountId)(
  "ca_01ARZ3NDEKTSV4RRFFQ69G5FAV"
)
const sampleProductId = Schema.decodeSync(ProductId)("prod_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const samplePriceId = Schema.decodeSync(PriceId)("price_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const sampleSubscriptionId = Schema.decodeSync(SubscriptionId)("sub_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const sampleCheckoutSessionId = Schema.decodeSync(CheckoutSessionId)("cs_01ARZ3NDEKTSV4RRFFQ69G5FAV")

export const paymentErrorSamples = {
  InvalidTransition: new InvalidTransition({ from: "processing", to: "succeeded" }),
  IdempotencyConflict: new IdempotencyConflict({ key: "idem_01ARZ3NDEKTSV4RRFFQ69G5FAV" }),
  AmountExceedsCapturable: new AmountExceedsCapturable({
    requested: makeMoney(1000n, "NGN"),
    capturable: makeMoney(400n, "NGN")
  }),
  PaymentNotFound: new PaymentNotFound({ paymentId: samplePaymentId }),
  NoEligibleConnector: new NoEligibleConnector({}),
  AllConnectorsFailed: new AllConnectorsFailed({
    attempts: [{ connectorAccountId: sampleConnectorAccountId, error: new ConnectorTimeout({}) }]
  }),
  VaultTokenInvalid: new VaultTokenInvalid({ token: "tok_unreadable" }),
  PaymentBlocked: new PaymentBlocked({ score: 92 }),
  ConnectorAccountInUse: new ConnectorAccountInUse(),
  MerchantNotFound: new MerchantNotFound({}),
  Unauthorized: new Unauthorized({}),
  Forbidden: new Forbidden({}),
  ConfirmationRequired: new ConfirmationRequired({}),
  ConfirmationCodeInvalid: new ConfirmationCodeInvalid({}),
  ValidationFailed: new ValidationFailed({
    issues: [{ path: ["amount"], message: "must be greater than zero" }]
  }),
  RateLimited: new RateLimited({})
} satisfies Record<PaymentError["_tag"], PaymentError>

export const sellingErrorSamples = {
  ProductNotFound: new ProductNotFound({ productId: sampleProductId }),
  PriceNotFound: new PriceNotFound({ priceId: samplePriceId }),
  CurrencyNotOffered: new CurrencyNotOffered({ currency: "NGN" }),
  RatesUnavailable: new RatesUnavailable({}),
  ImageTooLarge: new ImageTooLarge({ bytes: 6_291_456, maxBytes: 5_242_880 }),
  ImageTypeNotAllowed: new ImageTypeNotAllowed({ kind: "GIF" }),
  CheckoutSessionNotFound: new CheckoutSessionNotFound({ sessionId: sampleCheckoutSessionId }),
  CheckoutSessionExpired: new CheckoutSessionExpired({ sessionId: sampleCheckoutSessionId }),
  CheckoutLinkInvalid: new CheckoutLinkInvalid()
} satisfies Record<SellingError["_tag"], SellingError>

export const subscriptionErrorSamples = {
  SubscriptionNotFound: new SubscriptionNotFound({ subscriptionId: sampleSubscriptionId }),
  InvalidSubscriptionTransition: new InvalidSubscriptionTransition({ from: "ended", to: "active" }),
  SubscriptionLinkInvalid: new SubscriptionLinkInvalid({})
} satisfies Record<SubscriptionError["_tag"], SubscriptionError>

export const emailErrorSamples = {
  EmailUnavailable: new EmailUnavailable({})
} satisfies Record<EmailError["_tag"], EmailError>

const sampleMismatchId = Schema.decodeSync(ReconciliationMismatchId)("rcm_01ARZ3NDEKTSV4RRFFQ69G5FAV")

export const reconciliationErrorSamples = {
  ReconciliationMismatchNotFound: new ReconciliationMismatchNotFound({ mismatchId: sampleMismatchId })
} satisfies Record<ReconciliationError["_tag"], ReconciliationError>

const samplePayoutId = Schema.decodeSync(PayoutId)("po_01ARZ3NDEKTSV4RRFFQ69G5FAV")

export const payoutErrorSamples = {
  PayoutNotFound: new PayoutNotFound({ payoutId: samplePayoutId }),
  RecipientNotFound: new RecipientNotFound({}),
  InsufficientProviderBalance: new InsufficientProviderBalance({}),
  PayoutLimitExceeded: new PayoutLimitExceeded({}),
  PayoutNotAllowed: new PayoutNotAllowed({}),
  PayoutRejected: new PayoutRejected({ reason: "UNSPECIFIED_FAILURE" })
} satisfies Record<PayoutError["_tag"], PayoutError>

export const webhookErrorSamples = {
  WebhookEndpointNotFound: new WebhookEndpointNotFound({ endpointId: "whk_01ARZ3NDEKTSV4RRFFQ69G5FAV" }),
  WebhookDeliveryNotFound: new WebhookDeliveryNotFound({ deliveryId: "whk_01ARZ3NDEKTSV4RRFFQ69G5FAW" }),
  WebhookDeliveryNotReplayable: new WebhookDeliveryNotReplayable({
    deliveryId: "whk_01ARZ3NDEKTSV4RRFFQ69G5FAX",
    status: "succeeded"
  })
} satisfies Record<WebhookError["_tag"], WebhookError>

export type ErrorKind =
  | "connector"
  | "payment"
  | "payout"
  | "selling"
  | "subscription"
  | "email"
  | "reconciliation"
  | "webhook"

export interface ErrorTaxonomyEntry {
  readonly tag: DomainErrorTag
  readonly kind: ErrorKind
  readonly code: PublicCode
  readonly httpStatus: HttpStatus
  readonly retryable: boolean
}

const entry = (kind: ErrorKind, error: DomainError): ErrorTaxonomyEntry => ({
  tag: error._tag,
  kind,
  code: toPublicCode(error),
  httpStatus: httpStatus(error),
  retryable: isRetryable(error)
})

export const errorTaxonomy: ReadonlyArray<ErrorTaxonomyEntry> = [
  ...Object.values(connectorErrorSamples).map((error) => entry("connector", error)),
  ...Object.values(paymentErrorSamples).map((error) => entry("payment", error)),
  ...Object.values(payoutErrorSamples).map((error) => entry("payout", error)),
  ...Object.values(sellingErrorSamples).map((error) => entry("selling", error)),
  ...Object.values(subscriptionErrorSamples).map((error) => entry("subscription", error)),
  ...Object.values(emailErrorSamples).map((error) => entry("email", error)),
  ...Object.values(reconciliationErrorSamples).map((error) => entry("reconciliation", error)),
  ...Object.values(webhookErrorSamples).map((error) => entry("webhook", error))
]
