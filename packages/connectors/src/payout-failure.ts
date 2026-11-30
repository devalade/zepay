import { Schema } from "effect"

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
