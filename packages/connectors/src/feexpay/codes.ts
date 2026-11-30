import type { DeclineCode } from "@zepay/domain"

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
