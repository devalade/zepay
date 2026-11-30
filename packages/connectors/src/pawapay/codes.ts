import type { DeclineCode } from "@zepay/domain"
import type { PayoutFailureCode } from "../protocol.ts"

/**
 * What one pawaPay failure code means for Zepay. Most are declines; a few are
 * the request being wrong, the credentials failing, the provider being down, or
 * a deposit already in flight.
 */
export type PawapayFailure =
  | { readonly _tag: "declined"; readonly declineCode: DeclineCode }
  | { readonly _tag: "invalid"; readonly field: string }
  | { readonly _tag: "unavailable" }
  | { readonly _tag: "auth" }
  | { readonly _tag: "pending" }

export interface PawapayFailureRow {
  readonly rawCode: string
  readonly failure: PawapayFailure
}

const declined = (declineCode: DeclineCode): PawapayFailure => ({ _tag: "declined", declineCode })

export const pawapayFailureRows: ReadonlyArray<PawapayFailureRow> = [
  { rawCode: "INSUFFICIENT_BALANCE", failure: declined("insufficient_funds") },
  { rawCode: "PAYER_LIMIT_REACHED", failure: declined("limit_exceeded") },
  { rawCode: "WALLET_LIMIT_REACHED", failure: declined("limit_exceeded") },
  { rawCode: "AMOUNT_OUT_OF_BOUNDS", failure: declined("limit_exceeded") },
  { rawCode: "PAYMENT_NOT_APPROVED", failure: declined("do_not_honor") },
  { rawCode: "PAYER_NOT_FOUND", failure: { _tag: "invalid", field: "phoneNumber" } },
  { rawCode: "INVALID_PHONE_NUMBER", failure: { _tag: "invalid", field: "phoneNumber" } },
  { rawCode: "UNSPECIFIED_FAILURE", failure: declined("processing_error") },
  { rawCode: "UNKNOWN_ERROR", failure: declined("processing_error") },
  { rawCode: "PROVIDER_TEMPORARILY_UNAVAILABLE", failure: { _tag: "unavailable" } },
  { rawCode: "AUTHENTICATION_ERROR", failure: { _tag: "auth" } },
  { rawCode: "AUTHORISATION_ERROR", failure: { _tag: "auth" } },
  { rawCode: "NO_AUTHENTICATION", failure: { _tag: "auth" } },
  { rawCode: "INVALID_CURRENCY", failure: declined("currency_not_supported") },
  { rawCode: "PAYMENT_IN_PROGRESS", failure: { _tag: "pending" } }
]

const unknownFailure: PawapayFailure = declined("generic_decline")

export const failureOf = (rawCode: string): PawapayFailure =>
  pawapayFailureRows.find((row) => row.rawCode === rawCode)?.failure ?? unknownFailure

/** The decline a `FAILED` deposit reports. Codes that are not declines fold to `generic_decline`. */
export const declineCodeOf = (rawCode: string): DeclineCode => {
  const failure = failureOf(rawCode)
  return failure._tag === "declined" ? failure.declineCode : "generic_decline"
}

export const refundFailureRows: ReadonlyArray<PawapayFailureRow> = [
  { rawCode: "INVALID_STATE", failure: { _tag: "invalid", field: "refund" } },
  { rawCode: "DEPOSIT_ALREADY_REFUNDED", failure: { _tag: "invalid", field: "refund" } },
  { rawCode: "AMOUNT_TOO_LARGE", failure: { _tag: "invalid", field: "amount" } },
  { rawCode: "REFUND_IN_PROGRESS", failure: { _tag: "pending" } }
]

export const refundFailureOf = (rawCode: string): PawapayFailure =>
  refundFailureRows.find((row) => row.rawCode === rawCode)?.failure ?? failureOf(rawCode)

export interface PawapayPayoutFailureRow {
  readonly rawCode: string
  readonly code: PayoutFailureCode
}

const payoutCodeRows: ReadonlyArray<PawapayPayoutFailureRow> = [
  { rawCode: "PAWAPAY_WALLET_OUT_OF_FUNDS", code: "insufficient_provider_balance" },
  { rawCode: "INSUFFICIENT_BALANCE", code: "insufficient_provider_balance" },
  { rawCode: "RECIPIENT_NOT_FOUND", code: "recipient_not_found" },
  { rawCode: "INVALID_PHONE_NUMBER", code: "invalid_recipient" },
  { rawCode: "WALLET_LIMIT_REACHED", code: "payout_limit_exceeded" },
  { rawCode: "INVALID_AMOUNT", code: "payout_limit_exceeded" },
  { rawCode: "AMOUNT_OUT_OF_BOUNDS", code: "payout_limit_exceeded" },
  { rawCode: "PAYOUTS_NOT_ALLOWED", code: "payouts_not_allowed" },
  { rawCode: "PROVIDER_TEMPORARILY_UNAVAILABLE", code: "provider_unavailable" },
  { rawCode: "UNSPECIFIED_FAILURE", code: "processing_error" },
  { rawCode: "UNKNOWN_ERROR", code: "processing_error" }
]

/** pawaPay payout codes are a different vocabulary from deposit declines. */
export const payoutFailureOf = (rawCode: string): PayoutFailureCode =>
  payoutCodeRows.find((row) => row.rawCode === rawCode)?.code ?? "unknown"
