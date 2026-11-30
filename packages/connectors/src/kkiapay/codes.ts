import type { DeclineCode } from "@zepay/domain"

/**
 * What one KkiaPay failure code means for Zepay. KkiaPay writes some codes
 * twice (`insufficient_fund`, `insufficent_fund`) and sends at least one with a
 * space (`payment declined`), so the lookup normalizes case and spacing.
 */
export type KkiapayFailure =
  | { readonly _tag: "declined"; readonly declineCode: DeclineCode }
  | { readonly _tag: "invalid"; readonly field: string }

export interface KkiapayFailureRow {
  readonly rawCode: string
  readonly failure: KkiapayFailure
}

const declined = (declineCode: DeclineCode): KkiapayFailure => ({ _tag: "declined", declineCode })

export const kkiapayFailureRows: ReadonlyArray<KkiapayFailureRow> = [
  { rawCode: "processing_error", failure: declined("processing_error") },
  { rawCode: "insufficient_fund", failure: declined("insufficient_funds") },
  { rawCode: "insufficent_fund", failure: declined("insufficient_funds") },
  { rawCode: "card_declined", failure: declined("do_not_honor") },
  { rawCode: "payment declined", failure: declined("do_not_honor") },
  { rawCode: "invalid_number", failure: { _tag: "invalid", field: "phoneNumber" } }
]

const normalized = (rawCode: string): string =>
  rawCode
    .trim()
    .toLowerCase()
    .replaceAll(/\s+/g, " ")

const unknownFailure: KkiapayFailure = declined("generic_decline")

export const failureOf = (rawCode: string): KkiapayFailure =>
  kkiapayFailureRows.find((row) => row.rawCode === normalized(rawCode))?.failure ?? unknownFailure

/** The decline a failed transaction reports. Codes that are not declines fold to `generic_decline`. */
export const declineCodeOf = (rawCode: string): DeclineCode => {
  const failure = failureOf(rawCode)
  return failure._tag === "declined" ? failure.declineCode : "generic_decline"
}
