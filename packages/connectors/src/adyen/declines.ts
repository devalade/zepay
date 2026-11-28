import type { DeclineCode } from "@zepay/domain"

export interface AdyenDeclineRow {
  /** Adyen's `refusalReason`, lowercased. */
  readonly reason: string
  /** Adyen's `refusalReasonCode`, present on the rows Adyen documents. */
  readonly refusalReasonCode?: number
  readonly code: DeclineCode
}

/**
 * Adyen's documented refusal reasons, each mapped to one domain code. A reason
 * Adyen adds later falls through to the default rather than leaking a raw
 * string into `declineCode`.
 */
export const adyenDeclineRows: ReadonlyArray<AdyenDeclineRow> = [
  { reason: "refused", refusalReasonCode: 2, code: "generic_decline" },
  { reason: "referral", refusalReasonCode: 3, code: "generic_decline" },
  { reason: "acquirer error", refusalReasonCode: 4, code: "processing_error" },
  { reason: "blocked card", refusalReasonCode: 5, code: "do_not_honor" },
  { reason: "expired card", refusalReasonCode: 6, code: "expired_card" },
  { reason: "invalid amount", refusalReasonCode: 7, code: "processing_error" },
  { reason: "invalid card number", refusalReasonCode: 8, code: "card_not_supported" },
  { reason: "issuer unavailable", refusalReasonCode: 9, code: "processing_error" },
  { reason: "not supported", refusalReasonCode: 10, code: "card_not_supported" },
  { reason: "3d not authenticated", refusalReasonCode: 11, code: "authentication_required" },
  { reason: "not enough balance", refusalReasonCode: 12, code: "insufficient_funds" },
  { reason: "acquirer fraud", refusalReasonCode: 14, code: "fraud_suspected" },
  { reason: "cancelled", refusalReasonCode: 15, code: "generic_decline" },
  { reason: "shopper cancelled", refusalReasonCode: 16, code: "generic_decline" },
  { reason: "invalid pin", refusalReasonCode: 17, code: "generic_decline" },
  { reason: "pin tries exceeded", refusalReasonCode: 18, code: "generic_decline" },
  { reason: "pin validation not possible", refusalReasonCode: 19, code: "generic_decline" },
  { reason: "fraud", refusalReasonCode: 20, code: "fraud_suspected" },
  { reason: "not submitted", refusalReasonCode: 21, code: "processing_error" },
  { reason: "fraud-cancelled", refusalReasonCode: 22, code: "fraud_suspected" },
  { reason: "transaction not permitted", refusalReasonCode: 23, code: "do_not_honor" },
  { reason: "cvc declined", refusalReasonCode: 24, code: "incorrect_cvc" },
  { reason: "restricted card", refusalReasonCode: 25, code: "do_not_honor" },
  { reason: "revocation of auth", refusalReasonCode: 26, code: "generic_decline" },
  { reason: "declined non generic", refusalReasonCode: 27, code: "do_not_honor" },
  { reason: "withdrawal amount exceeded", refusalReasonCode: 28, code: "limit_exceeded" },
  { reason: "withdrawal count exceeded", refusalReasonCode: 29, code: "limit_exceeded" },
  { reason: "issuer suspected fraud", refusalReasonCode: 31, code: "fraud_suspected" },
  { reason: "avs declined", refusalReasonCode: 32, code: "generic_decline" },
  { reason: "card requires online pin", refusalReasonCode: 33, code: "authentication_required" },
  { reason: "no checking account available on card", refusalReasonCode: 34, code: "card_not_supported" },
  { reason: "no savings account available on card", refusalReasonCode: 35, code: "card_not_supported" },
  { reason: "mobile pin required", refusalReasonCode: 36, code: "authentication_required" },
  { reason: "contactless fallback", refusalReasonCode: 37, code: "generic_decline" },
  { reason: "authentication required", refusalReasonCode: 38, code: "authentication_required" },
  { reason: "rreq not received from ds", refusalReasonCode: 39, code: "processing_error" },
  { reason: "current aid is in penalty box", refusalReasonCode: 40, code: "processing_error" },
  { reason: "cvm required restart payment", refusalReasonCode: 41, code: "generic_decline" },
  { reason: "3ds authentication error", refusalReasonCode: 42, code: "processing_error" },
  {
    reason: "transaction blocked by adyen to prevent excessive retry fees",
    refusalReasonCode: 46,
    code: "do_not_honor"
  },
  { reason: "token revoked", refusalReasonCode: 50, code: "card_not_supported" },
  { reason: "internal error", code: "processing_error" },
  { reason: "invalid cvc", code: "incorrect_cvc" },
  { reason: "lost card", code: "lost_or_stolen" },
  { reason: "stolen card", code: "lost_or_stolen" },
  { reason: "unsupported currency", code: "currency_not_supported" },
  { reason: "currency not supported", code: "currency_not_supported" }
]

const byReason = new Map(adyenDeclineRows.map((row) => [row.reason, row.code]))

const byRefusalReasonCode = new Map(
  adyenDeclineRows.flatMap((row) =>
    row.refusalReasonCode === undefined ? [] : [[row.refusalReasonCode, row.reason] as const]
  )
)

const normalize = (value: string | undefined): string | undefined => {
  if (value === undefined) {
    return undefined
  }
  const trimmed = value.trim().toLowerCase()
  return trimmed.length === 0 ? undefined : trimmed
}

export interface AdyenDeclineInput {
  readonly resultCode: string
  readonly refusalReason?: string | undefined
  readonly refusalReasonCode?: number | undefined
  readonly errorCode?: string | undefined
}

const reasonOf = (input: AdyenDeclineInput): string | undefined => {
  const fromReason = normalize(input.refusalReason)
  if (fromReason !== undefined) {
    return fromReason
  }
  if (input.refusalReasonCode !== undefined) {
    return byRefusalReasonCode.get(input.refusalReasonCode)
  }
  return normalize(input.errorCode)
}

/**
 * Total: an unmapped reason becomes `processing_error` when Adyen itself
 * reported `resultCode: Error`, and `generic_decline` everywhere else.
 */
export const declineCodeOf = (input: AdyenDeclineInput): DeclineCode => {
  const reason = reasonOf(input)
  const mapped = reason === undefined ? undefined : byReason.get(reason)
  if (mapped !== undefined) {
    return mapped
  }
  return input.resultCode === "Error" ? "processing_error" : "generic_decline"
}
