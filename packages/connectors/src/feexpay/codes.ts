import type { DeclineCode } from "@zepay/domain"
import type { PayoutFailureCode } from "../protocol.ts"

/**
 * What one FeexPay failure reason means for Zepay. Most are declines; a payer
 * the network does not know is the phone number being wrong.
 */
export type FeexpayFailure =
  | { readonly _tag: "declined"; readonly declineCode: DeclineCode }
  | { readonly _tag: "invalid"; readonly field: string }

export interface FeexpayFailureRow {
  readonly rawReason: string
  readonly failure: FeexpayFailure
}

const declined = (declineCode: DeclineCode): FeexpayFailure => ({ _tag: "declined", declineCode })

export const feexpayFailureRows: ReadonlyArray<FeexpayFailureRow> = [
  {
    rawReason: "LOW_BALANCE_OR_PAYEE_LIMIT_REACHED_OR_NOT_ALLOWED",
    failure: declined("insufficient_funds")
  },
  { rawReason: "PAYER_NOT_FOUND", failure: { _tag: "invalid", field: "phoneNumber" } }
]

const unknownFailure: FeexpayFailure = declined("generic_decline")

export const failureOf = (rawReason: string | undefined): FeexpayFailure =>
  rawReason === undefined || rawReason === ""
    ? unknownFailure
    : feexpayFailureRows.find((row) => row.rawReason === rawReason)?.failure ?? unknownFailure

/** The decline a `FAILED` payment reports. Reasons that are not declines fold to `generic_decline`. */
export const declineCodeOf = (rawReason: string | undefined): DeclineCode => {
  const failure = failureOf(rawReason)
  return failure._tag === "declined" ? failure.declineCode : "generic_decline"
}

export interface FeexpayPayoutFailureRow {
  readonly rawReason: string
  readonly code: PayoutFailureCode
}

const payoutFailureRows: ReadonlyArray<FeexpayPayoutFailureRow> = [
  { rawReason: "PAYER_NOT_FOUND", code: "recipient_not_found" },
  { rawReason: "RECIPIENT_NOT_FOUND", code: "recipient_not_found" },
  {
    rawReason: "LOW_BALANCE_OR_PAYEE_LIMIT_REACHED_OR_NOT_ALLOWED",
    code: "insufficient_provider_balance"
  }
]

/** FeexPay payout statuses carry a reason; one without a known code is `unknown`. */
export const payoutFailureOf = (rawReason: string | undefined): PayoutFailureCode =>
  rawReason === undefined || rawReason === ""
    ? "unknown"
    : payoutFailureRows.find((row) => row.rawReason === rawReason)?.code ?? "unknown"
