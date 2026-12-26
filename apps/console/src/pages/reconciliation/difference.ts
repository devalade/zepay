import { formatMoney, makeMoney } from "@zepay/domain"
import type { MismatchKind, MismatchSide, Money, ReconciliationMismatch, ReconciliationSubject } from "@zepay/domain"

const kinds = {
  status_differs: "Different outcome",
  amount_differs: "Different amount",
  fee_differs: "Different fee",
  missing_at_provider: "Missing at the provider",
  missing_in_zepay: "Missing in Zepay"
} as const satisfies Record<MismatchKind, string>

const subjects = {
  payin: "Payment",
  payout: "Payout",
  refund: "Refund"
} as const satisfies Record<ReconciliationSubject, string>

export const kindOf = (difference: ReconciliationMismatch): string => kinds[difference.kind]

export const subjectOf = (difference: ReconciliationMismatch): string => subjects[difference.subject]

const moneyOf = (minor: bigint | undefined, side: MismatchSide): Money | undefined =>
  minor === undefined || side.currency === undefined ? undefined : makeMoney(minor, side.currency)

export const amountOf = (side: MismatchSide): Money | undefined => moneyOf(side.amountMinor, side)

export const feeOf = (side: MismatchSide): Money | undefined => moneyOf(side.feeMinor, side)

const outcomes: ReadonlyMap<string, string> = new Map([
  ["succeeded", "went through"],
  ["failed", "failed"],
  ["pending", "is still waiting"],
  ["processing", "is still waiting"],
  ["canceled", "was canceled"],
  ["requires_capture", "is held, not taken"]
])

export const outcomeOf = (side: MismatchSide): string | undefined =>
  side.status === undefined ? undefined : (outcomes.get(side.status) ?? `is ${side.status.replaceAll("_", " ")}`)

const said = (money: Money | undefined): string => (money === undefined ? "nothing" : formatMoney(money))

/** What each side says, in one or two sentences. */
export const factOf = (difference: ReconciliationMismatch, provider: string): string => {
  const { zepay, provider: theirs } = difference
  switch (difference.kind) {
    case "status_differs":
      return `Zepay says it ${outcomeOf(zepay) ?? "has no outcome"}. ${provider} says it ${outcomeOf(theirs) ?? "has no outcome"}.`
    case "amount_differs":
      return `Zepay has ${said(amountOf(zepay))}. ${provider} has ${said(amountOf(theirs))}.`
    case "fee_differs":
      return `Zepay expected a fee of ${said(feeOf(zepay))}. ${provider} took ${said(feeOf(theirs))}.`
    case "missing_at_provider":
      return `Zepay has it. ${provider} has no trace of it.`
    case "missing_in_zepay":
      return `${provider} has it. Zepay has no trace of it.`
  }
}

/** Where to look next. */
export const adviceOf = (difference: ReconciliationMismatch, provider: string): string => {
  switch (difference.kind) {
    case "status_differs":
      return `The money is at ${provider}, so trust what they say. Look it up there before you deliver or refund.`
    case "amount_differs":
      return `Ask ${provider} why the amount changed.`
    case "fee_differs":
      return `Your fees for ${provider} may have changed. Update them on the Providers page.`
    case "missing_at_provider":
      return `Check that the money reached your ${provider} balance.`
    case "missing_in_zepay":
      return `It may have been made directly at ${provider}. Look it up there.`
  }
}
