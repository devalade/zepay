import type { DeclineCode } from "@zepay/domain"

/**
 * Flutterwave reports the reason in `data.processor_response` as free text, and
 * the same reason arrives spelled several ways across card and mobile money.
 * Both spellings normalise to one key, so the table below carries one row per
 * spelling and the test suite asserts each row.
 */
export const flutterwaveDeclineTable: ReadonlyArray<{
  readonly processorResponse: string
  readonly declineCode: DeclineCode
}> = [
  { processorResponse: "Insufficient funds", declineCode: "insufficient_funds" },
  { processorResponse: "INSUFFICIENT_FUNDS", declineCode: "insufficient_funds" },
  { processorResponse: "Declined", declineCode: "generic_decline" },
  { processorResponse: "DECLINED", declineCode: "generic_decline" },
  { processorResponse: "Invalid card", declineCode: "card_not_supported" },
  { processorResponse: "INVALID_CARD", declineCode: "card_not_supported" },
  { processorResponse: "CARD_NOT_SUPPORTED", declineCode: "card_not_supported" },
  { processorResponse: "Expired card", declineCode: "expired_card" },
  { processorResponse: "EXPIRED_CARD", declineCode: "expired_card" },
  { processorResponse: "Incorrect CVC", declineCode: "incorrect_cvc" },
  { processorResponse: "INCORRECT_CVC", declineCode: "incorrect_cvc" },
  { processorResponse: "Do not honor", declineCode: "do_not_honor" },
  { processorResponse: "DO_NOT_HONOR", declineCode: "do_not_honor" },
  { processorResponse: "Not permitted", declineCode: "do_not_honor" },
  { processorResponse: "NOT_PERMITTED", declineCode: "do_not_honor" },
  { processorResponse: "Fraud suspected", declineCode: "fraud_suspected" },
  { processorResponse: "FRAUD", declineCode: "fraud_suspected" },
  { processorResponse: "Lost card", declineCode: "lost_or_stolen" },
  { processorResponse: "LOST_CARD", declineCode: "lost_or_stolen" },
  { processorResponse: "Stolen card", declineCode: "lost_or_stolen" },
  { processorResponse: "STOLEN_CARD", declineCode: "lost_or_stolen" },
  { processorResponse: "Timeout", declineCode: "processing_error" },
  { processorResponse: "TIMEOUT", declineCode: "processing_error" },
  { processorResponse: "Authentication required", declineCode: "authentication_required" },
  { processorResponse: "AUTHENTICATION_REQUIRED", declineCode: "authentication_required" },
  { processorResponse: "Currency not supported", declineCode: "currency_not_supported" },
  { processorResponse: "CURRENCY_NOT_SUPPORTED", declineCode: "currency_not_supported" },
  { processorResponse: "Limit exceeded", declineCode: "limit_exceeded" },
  { processorResponse: "LIMIT_EXCEEDED", declineCode: "limit_exceeded" }
]

const normalise = (raw: string): string => raw.toLowerCase().replaceAll(/[^a-z0-9]/g, "")

const byNormalisedResponse = new Map(
  flutterwaveDeclineTable.map((row) => [normalise(row.processorResponse), row.declineCode] as const)
)

export const declineCodeOf = (processorResponse: string): DeclineCode =>
  byNormalisedResponse.get(normalise(processorResponse)) ?? "generic_decline"
