import { Schema } from "effect"
import { ConnectorAccountId, PaymentId } from "../ids.ts"
import { Money } from "../money.ts"
import { ConnectorError } from "./connector.ts"

export const ValidationIssue = Schema.Struct({
  path: Schema.Array(Schema.String),
  message: Schema.String
})

export type ValidationIssue = typeof ValidationIssue.Type

export const AttemptFailure = Schema.Struct({
  connectorAccountId: ConnectorAccountId,
  error: ConnectorError
})

export type AttemptFailure = typeof AttemptFailure.Type

export class InvalidTransition extends Schema.TaggedError<InvalidTransition>()(
  "InvalidTransition",
  { from: Schema.String, to: Schema.String }
) {}

export class IdempotencyConflict extends Schema.TaggedError<IdempotencyConflict>()(
  "IdempotencyConflict",
  { key: Schema.String }
) {}

export class AmountExceedsCapturable extends Schema.TaggedError<AmountExceedsCapturable>()(
  "AmountExceedsCapturable",
  { requested: Money, capturable: Money }
) {}

export class PaymentNotFound extends Schema.TaggedError<PaymentNotFound>()("PaymentNotFound", {
  paymentId: PaymentId
}) {}

export class NoEligibleConnector extends Schema.TaggedError<NoEligibleConnector>()(
  "NoEligibleConnector",
  {}
) {}

export class AllConnectorsFailed extends Schema.TaggedError<AllConnectorsFailed>()(
  "AllConnectorsFailed",
  { attempts: Schema.NonEmptyArray(AttemptFailure) }
) {}

export class VaultTokenInvalid extends Schema.TaggedError<VaultTokenInvalid>()("VaultTokenInvalid", {
  token: Schema.String
}) {}

export class PaymentBlocked extends Schema.TaggedError<PaymentBlocked>()("PaymentBlocked", {
  score: Schema.Int
}) {}

/**
 * A payment, refund or payout once went through this account, so the record of
 * it must stay. Turning it off stops new ones.
 */
export class ConnectorAccountInUse extends Schema.TaggedError<ConnectorAccountInUse>()("ConnectorAccountInUse", {}) {}

export class MerchantNotFound extends Schema.TaggedError<MerchantNotFound>()("MerchantNotFound", {}) {}

export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", {}) {}

/** A signed-in browser must type the code from the seller's email before this action. */
export class ConfirmationRequired extends Schema.TaggedError<ConfirmationRequired>()("ConfirmationRequired", {}) {}

/** The code is wrong, expired or was tried too often. Which one it is stays unsaid. */
export class ConfirmationCodeInvalid extends Schema.TaggedError<ConfirmationCodeInvalid>()(
  "ConfirmationCodeInvalid",
  {}
) {}

export class Forbidden extends Schema.TaggedError<Forbidden>()("Forbidden", {}) {}

export class ValidationFailed extends Schema.TaggedError<ValidationFailed>()("ValidationFailed", {
  issues: Schema.NonEmptyArray(ValidationIssue)
}) {}

export class RateLimited extends Schema.TaggedError<RateLimited>()("RateLimited", {}) {}

export const PaymentError = Schema.Union([
  InvalidTransition,
  IdempotencyConflict,
  AmountExceedsCapturable,
  PaymentNotFound,
  NoEligibleConnector,
  AllConnectorsFailed,
  VaultTokenInvalid,
  PaymentBlocked,
  MerchantNotFound,
  Unauthorized,
  Forbidden,
  ConfirmationRequired,
  ConfirmationCodeInvalid,
  ValidationFailed,
  RateLimited,
  ConnectorAccountInUse
])

export type PaymentError = typeof PaymentError.Type
