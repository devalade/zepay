import { Schema } from "effect"
import { PayoutId } from "../ids.ts"

export class PayoutNotFound extends Schema.TaggedError<PayoutNotFound>()("PayoutNotFound", {
  payoutId: PayoutId
}) {}

/**
 * The wallet the payout names does not exist at the provider. A phone number
 * that is wrong for the network lands here, and no other provider account can
 * find it either.
 */
export class RecipientNotFound extends Schema.TaggedError<RecipientNotFound>()("RecipientNotFound", {}) {}

/**
 * The merchant's own balance at the provider is too low for this payout. It is
 * a refusal before acceptance, so another provider account may still pay.
 */
export class InsufficientProviderBalance extends Schema.TaggedError<InsufficientProviderBalance>()(
  "InsufficientProviderBalance",
  {}
) {}

/** The amount is above or below what the provider or the wallet accepts. */
export class PayoutLimitExceeded extends Schema.TaggedError<PayoutLimitExceeded>()(
  "PayoutLimitExceeded",
  {}
) {}

/** Payouts are turned off on the provider account, or the account may not send them. */
export class PayoutNotAllowed extends Schema.TaggedError<PayoutNotAllowed>()("PayoutNotAllowed", {}) {}

/** The provider refused the payout for a reason that has no more specific code. */
export class PayoutRejected extends Schema.TaggedError<PayoutRejected>()("PayoutRejected", {
  reason: Schema.String
}) {}

export const PayoutError = Schema.Union([
  PayoutNotFound,
  RecipientNotFound,
  InsufficientProviderBalance,
  PayoutLimitExceeded,
  PayoutNotAllowed,
  PayoutRejected
])

export type PayoutError = typeof PayoutError.Type
