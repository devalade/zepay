import { Schema } from "effect"
import {
  CaptureMode,
  ConnectorError,
  CurrencyCode,
  DeclineCode,
  Money,
  NetworkTokenExpiry,
  NextAction,
  RefundState,
  Timestamp
} from "@zepay/domain"
import type { ConnectorAccountId, PaymentId, PaymentMethod, PayoutId, Recipient, RefundId } from "@zepay/domain"

export const connectorKinds = [
  "simulator",
  "stripe",
  "adyen",
  "checkout",
  "paystack",
  "flutterwave",
  "pawapay",
  "fedapay",
  "feexpay",
  "payplus",
  "kkiapay"
] as const

export const ConnectorKind = Schema.Literals(connectorKinds)

export type ConnectorKind = typeof ConnectorKind.Type

export const paymentMethodKinds = ["card", "mobile_money", "bank_transfer", "wallet_redirect"] as const

export const PaymentMethodKind = Schema.Literals(paymentMethodKinds)

export type PaymentMethodKind = typeof PaymentMethodKind.Type

/**
 * ISO 3166-1 alpha-2 country code. Kept as a local brand because the domain
 * package models money, ids and payments, not addresses.
 */
export const CountryCode = Schema.String.pipe(Schema.brand("CountryCode"))

export type CountryCode = typeof CountryCode.Type

export const countryCode = (value: string): CountryCode => Schema.decodeSync(CountryCode)(value)

/**
 * The identifier a PSP assigns to an object it holds (a payment, a refund).
 * Opaque and only meaningful to the connector that produced it.
 */
export const ConnectorReference = Schema.String.pipe(Schema.brand("ConnectorReference"))

export type ConnectorReference = typeof ConnectorReference.Type

export const connectorReference = (value: string): ConnectorReference => Schema.decodeSync(ConnectorReference)(value)

export const webhookStyles = [
  "hmac_sha256",
  "hmac_sha512",
  "asymmetric_signature",
  "basic_auth",
  "shared_secret",
  "none"
] as const

export const WebhookStyle = Schema.Literals(webhookStyles)

export type WebhookStyle = typeof WebhookStyle.Type

/**
 * What a connector account can do. Routing reads this to decide eligibility,
 * the dashboard renders it, and adapters declare it once.
 */
export const PayoutCapabilities = Schema.Struct({
  currencies: Schema.Array(CurrencyCode),
  countries: Schema.Array(CountryCode)
})

export type PayoutCapabilities = typeof PayoutCapabilities.Type

export const ConnectorCapabilities = Schema.Struct({
  connector: ConnectorKind,
  methods: Schema.Array(PaymentMethodKind),
  currencies: Schema.Array(CurrencyCode),
  countries: Schema.Array(CountryCode),
  captureModes: Schema.Array(CaptureMode),
  webhook: WebhookStyle,
  partialCapture: Schema.Boolean,
  partialRefund: Schema.Boolean,
  multipleCapture: Schema.Boolean,
  voidAuthorization: Schema.Boolean,
  sync: Schema.Boolean,
  /** True only when the provider accepts a network token instead of the card. */
  networkTokens: Schema.Boolean,
  /** Present only on accounts that can send money out. */
  payouts: Schema.optionalKey(PayoutCapabilities)
})

export type ConnectorCapabilities = typeof ConnectorCapabilities.Type

/**
 * Normalized state of a payment at the PSP. A decline is a status here, not an
 * error: the sync call itself succeeded.
 */
export const PendingStatus = Schema.TaggedStruct("pending", {
  rawStatus: Schema.String
})

export const RequiresActionStatus = Schema.TaggedStruct("requires_action", {
  nextAction: NextAction,
  rawStatus: Schema.String
})

export const AuthorizedStatus = Schema.TaggedStruct("authorized", {
  amount: Money,
  rawStatus: Schema.String
})

export const PartiallyCapturedStatus = Schema.TaggedStruct("partially_captured", {
  authorizedAmount: Money,
  capturedAmount: Money,
  rawStatus: Schema.String
})

export const CapturedStatus = Schema.TaggedStruct("captured", {
  amount: Money,
  rawStatus: Schema.String
})

export const CanceledStatus = Schema.TaggedStruct("canceled", {
  rawStatus: Schema.String
})

export const DeclinedStatus = Schema.TaggedStruct("declined", {
  declineCode: DeclineCode,
  rawCode: Schema.String,
  rawMessage: Schema.String
})

export const ConnectorSyncStatus = Schema.Union([
  PendingStatus,
  RequiresActionStatus,
  AuthorizedStatus,
  PartiallyCapturedStatus,
  CapturedStatus,
  CanceledStatus,
  DeclinedStatus
])

export type ConnectorSyncStatus = typeof ConnectorSyncStatus.Type

export interface AuthorizeRequest {
  readonly paymentId: PaymentId
  readonly connectorAccountId: ConnectorAccountId
  readonly amount: Money
  readonly captureMode: CaptureMode
  readonly paymentMethod: PaymentMethod
  /**
   * Present only when the provider accepts network tokens and the vaulted card
   * has an active one. The card itself stays in the vault.
   */
  readonly networkToken?: NetworkTokenUse
  readonly idempotencyKey: string
  readonly metadata: Readonly<Record<string, string>>
  readonly description?: string
  readonly country?: CountryCode
  readonly returnUrl?: string
}

export const NetworkTokenUse = Schema.Struct({
  tokenRef: Schema.String,
  networkToken: Schema.String,
  last4: Schema.String,
  expiry: NetworkTokenExpiry,
  cryptogram: Schema.String,
  eci: Schema.String
})

export type NetworkTokenUse = typeof NetworkTokenUse.Type

/**
 * `captured` means the provider keeps the money without a capture call from
 * Zepay; `pending` means it accepted the request but has not authorized yet, so
 * the payment stays processing until a webhook or sync settles it.
 */
export const AuthorizedResult = Schema.TaggedStruct("authorized", {
  reference: ConnectorReference,
  amount: Money,
  rawStatus: Schema.String,
  captured: Schema.optionalKey(Schema.Literal(true)),
  pending: Schema.optionalKey(Schema.Literal(true)),
  fee: Schema.optionalKey(Money)
})

export const RequiresActionResult = Schema.TaggedStruct("requires_action", {
  reference: ConnectorReference,
  amount: Money,
  nextAction: NextAction,
  rawStatus: Schema.String,
  fee: Schema.optionalKey(Money)
})

export const AuthorizeResult = Schema.Union([AuthorizedResult, RequiresActionResult])

export type AuthorizeResult = typeof AuthorizeResult.Type

export interface CaptureRequest {
  readonly paymentId: PaymentId
  readonly reference: ConnectorReference
  readonly amount: Money
  readonly idempotencyKey: string
}

export const CaptureResult = Schema.TaggedStruct("captured", {
  reference: ConnectorReference,
  amount: Money,
  rawStatus: Schema.String
})

export type CaptureResult = typeof CaptureResult.Type

export interface VoidRequest {
  readonly paymentId: PaymentId
  readonly reference: ConnectorReference
  readonly idempotencyKey: string
}

export const VoidResult = Schema.TaggedStruct("voided", {
  reference: ConnectorReference,
  rawStatus: Schema.String
})

export type VoidResult = typeof VoidResult.Type

export interface RefundRequest {
  readonly paymentId: PaymentId
  readonly refundId: RefundId
  readonly reference: ConnectorReference
  readonly amount: Money
  readonly idempotencyKey: string
  readonly reason?: string
}

export const RefundResult = Schema.TaggedStruct("refunded", {
  reference: ConnectorReference,
  refundReference: ConnectorReference,
  amount: Money,
  rawStatus: Schema.String,
  fee: Schema.optionalKey(Money)
})

export type RefundResult = typeof RefundResult.Type

export interface SyncRequest {
  readonly reference: ConnectorReference
}
export const SyncResult = Schema.Struct({
  reference: ConnectorReference,
  status: ConnectorSyncStatus,
  fee: Schema.optionalKey(Money)
})

export type SyncResult = typeof SyncResult.Type

/**
 * Why a provider refused a payout before accepting it, in the one language
 * routing and the merchant see. `recipient_not_found` and
 * `insufficient_provider_balance` are the two an operator can act on; the rest
 * are reported as a rejection with their raw code kept beside them.
 */
export const payoutFailureCodes = [
  "recipient_not_found",
  "insufficient_provider_balance",
  "payout_limit_exceeded",
  "payouts_not_allowed",
  "invalid_recipient",
  "provider_unavailable",
  "processing_error",
  "unknown"
] as const

export const PayoutFailureCode = Schema.Literals(payoutFailureCodes)

export type PayoutFailureCode = typeof PayoutFailureCode.Type

export interface PayoutRequest {
  readonly payoutId: PayoutId
  readonly connectorAccountId: ConnectorAccountId
  readonly amount: Money
  readonly recipient: Recipient
  readonly idempotencyKey: string
  readonly reason?: string
  readonly country?: CountryCode
}

export const PayoutAccepted = Schema.TaggedStruct("accepted", {
  reference: ConnectorReference,
  amount: Money,
  rawStatus: Schema.String,
  fee: Schema.optionalKey(Money)
})

export type PayoutAccepted = typeof PayoutAccepted.Type

export const PayoutSucceeded = Schema.TaggedStruct("succeeded", {
  reference: ConnectorReference,
  amount: Money,
  rawStatus: Schema.String,
  fee: Schema.optionalKey(Money)
})

export type PayoutSucceeded = typeof PayoutSucceeded.Type

export const PayoutRejected = Schema.TaggedStruct("rejected", {
  code: PayoutFailureCode,
  rawCode: Schema.String,
  rawMessage: Schema.String
})

export type PayoutRejected = typeof PayoutRejected.Type

export const PayoutFailed = Schema.TaggedStruct("failed", {
  code: PayoutFailureCode,
  rawCode: Schema.String,
  rawMessage: Schema.String
})

export type PayoutFailed = typeof PayoutFailed.Type

export const PayoutResult = Schema.Union([
  PayoutAccepted,
  PayoutSucceeded,
  PayoutRejected,
  PayoutFailed
])

export type PayoutResult = typeof PayoutResult.Type

/** What a status read can say: still moving, done, or done unsuccessfully. */
export const PayoutSyncResult = Schema.Union([PayoutAccepted, PayoutSucceeded, PayoutFailed])

export type PayoutSyncResult = typeof PayoutSyncResult.Type

export interface PayoutSyncRequest extends PayoutRequest {
  /**
   * The provider's handle once a payout call returned one. Absent when the
   * first call never answered, so an adapter that can replay idempotently does
   * so instead of guessing an id.
   */
  readonly reference?: ConnectorReference
}

/**
 * One row of a provider's transaction history, which reconciliation reads to
 * find records Zepay never saw. Amounts are the provider's own minor units; the
 * currency is absent when the history endpoint does not name it.
 */
export const providerTransactionKinds = ["payin", "payout", "refund"] as const

export const ProviderTransactionKind = Schema.Literals(providerTransactionKinds)

export type ProviderTransactionKind = typeof ProviderTransactionKind.Type

export const providerTransactionStatuses = ["succeeded", "pending", "failed", "canceled"] as const

export const ProviderTransactionStatus = Schema.Literals(providerTransactionStatuses)

export type ProviderTransactionStatus = typeof ProviderTransactionStatus.Type

export const ProviderTransaction = Schema.Struct({
  reference: Schema.String,
  kind: ProviderTransactionKind,
  status: ProviderTransactionStatus,
  amountMinor: Schema.BigInt,
  currency: Schema.optionalKey(CurrencyCode),
  feeMinor: Schema.optionalKey(Schema.BigInt),
  occurredAt: Timestamp
})

export type ProviderTransaction = typeof ProviderTransaction.Type

/** A day range, both ends included and already in the provider's format. */
export interface ListTransactionsRequest {
  readonly from: string
  readonly to: string
}

/**
 * A refund's state at the PSP. Same three states as the domain `RefundState`,
 * but a decline carries the error that explains it, and `pending` is the
 * answer to "the PSP has not decided yet" rather than a failure of the call.
 */
export const PendingRefundStatus = Schema.TaggedStruct("pending", {
  rawStatus: Schema.String
})

export const SucceededRefundStatus = Schema.TaggedStruct("succeeded", {
  amount: Money,
  rawStatus: Schema.String
})

export const FailedRefundStatus = Schema.TaggedStruct("failed", {
  error: ConnectorError,
  rawStatus: Schema.String
})

export const RefundSyncStatus = Schema.Union([PendingRefundStatus, SucceededRefundStatus, FailedRefundStatus])

export type RefundSyncStatus = typeof RefundSyncStatus.Type

export interface SyncRefundRequest {
  readonly refundId: RefundId
  readonly reference: ConnectorReference
  readonly refundReference: string
}

/**
 * A verified-able inbound webhook. `rawBody` is the exact bytes as text because
 * signatures cover the bytes, not a re-serialized object. `headers` uses
 * lowercased names.
 */
export interface WebhookRequest {
  readonly rawBody: string
  readonly headers: Readonly<Record<string, string>>
  /** Present when the caller knows them, for RFC 9421 signature bases. */
  readonly method?: string
  readonly url?: string
}

export const PaymentWebhookEvent = Schema.TaggedStruct("payment", {
  eventId: Schema.String,
  occurredAt: Timestamp,
  rawType: Schema.String,
  reference: ConnectorReference,
  /**
   * The PSP's own handle for this payment when the callback is the first place
   * it is known (KkiaPay's transaction id). The inbound path stores it as the
   * attempt's reference so a later sync, capture or refund can use it.
   */
  providerReference: Schema.optionalKey(ConnectorReference),
  status: ConnectorSyncStatus
})

export const RefundWebhookEvent = Schema.TaggedStruct("refund", {
  eventId: Schema.String,
  occurredAt: Timestamp,
  rawType: Schema.String,
  reference: ConnectorReference,
  paymentReference: ConnectorReference,
  status: RefundState,
  amount: Money
})

export const WebhookEvent = Schema.Union([PaymentWebhookEvent, RefundWebhookEvent])

export type WebhookEvent = typeof WebhookEvent.Type
