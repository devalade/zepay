import type { DeclineCode } from "@zepay/domain"

export interface CheckoutDeclineRow {
  readonly responseCode: string
  readonly declineCode: DeclineCode
}

/**
 * Checkout.com `response_code` to domain `DeclineCode`. Every row is taken from
 * the published API response code table; codes the provider documents for a
 * different meaning are deliberately absent and fall through to
 * `generic_decline`.
 */
export const checkoutDeclineTable: ReadonlyArray<CheckoutDeclineRow> = [
  { responseCode: "20005", declineCode: "do_not_honor" },
  { responseCode: "20051", declineCode: "insufficient_funds" },
  { responseCode: "50003", declineCode: "insufficient_funds" },
  { responseCode: "50280", declineCode: "insufficient_funds" },
  { responseCode: "20054", declineCode: "expired_card" },
  { responseCode: "30033", declineCode: "expired_card" },
  { responseCode: "20055", declineCode: "incorrect_cvc" },
  { responseCode: "20082", declineCode: "incorrect_cvc" },
  { responseCode: "200N7", declineCode: "incorrect_cvc" },
  { responseCode: "20124", declineCode: "incorrect_cvc" },
  { responseCode: "20103", declineCode: "card_not_supported" },
  { responseCode: "200T3", declineCode: "card_not_supported" },
  { responseCode: "20106", declineCode: "currency_not_supported" },
  { responseCode: "20061", declineCode: "limit_exceeded" },
  { responseCode: "20065", declineCode: "limit_exceeded" },
  { responseCode: "200P1", declineCode: "limit_exceeded" },
  { responseCode: "200P9", declineCode: "limit_exceeded" },
  { responseCode: "30021", declineCode: "limit_exceeded" },
  { responseCode: "30022", declineCode: "limit_exceeded" },
  { responseCode: "40151", declineCode: "limit_exceeded" },
  { responseCode: "40152", declineCode: "limit_exceeded" },
  { responseCode: "40153", declineCode: "limit_exceeded" },
  { responseCode: "40154", declineCode: "limit_exceeded" },
  { responseCode: "40155", declineCode: "limit_exceeded" },
  { responseCode: "50513", declineCode: "limit_exceeded" },
  { responseCode: "50514", declineCode: "limit_exceeded" },
  { responseCode: "50515", declineCode: "limit_exceeded" },
  { responseCode: "50517", declineCode: "limit_exceeded" },
  { responseCode: "30041", declineCode: "lost_or_stolen" },
  { responseCode: "30043", declineCode: "lost_or_stolen" },
  { responseCode: "20059", declineCode: "fraud_suspected" },
  { responseCode: "20183", declineCode: "fraud_suspected" },
  { responseCode: "30034", declineCode: "fraud_suspected" },
  { responseCode: "41101", declineCode: "fraud_suspected" },
  { responseCode: "41201", declineCode: "fraud_suspected" },
  { responseCode: "41202", declineCode: "fraud_suspected" },
  { responseCode: "41203", declineCode: "fraud_suspected" },
  { responseCode: "41204", declineCode: "fraud_suspected" },
  { responseCode: "41205", declineCode: "fraud_suspected" },
  { responseCode: "41206", declineCode: "fraud_suspected" },
  { responseCode: "41301", declineCode: "fraud_suspected" },
  { responseCode: "42101", declineCode: "fraud_suspected" },
  { responseCode: "42201", declineCode: "fraud_suspected" },
  { responseCode: "42202", declineCode: "fraud_suspected" },
  { responseCode: "42203", declineCode: "fraud_suspected" },
  { responseCode: "42204", declineCode: "fraud_suspected" },
  { responseCode: "42205", declineCode: "fraud_suspected" },
  { responseCode: "42206", declineCode: "fraud_suspected" },
  { responseCode: "42301", declineCode: "fraud_suspected" },
  { responseCode: "43101", declineCode: "fraud_suspected" },
  { responseCode: "43102", declineCode: "fraud_suspected" },
  { responseCode: "43201", declineCode: "fraud_suspected" },
  { responseCode: "43202", declineCode: "fraud_suspected" },
  { responseCode: "43203", declineCode: "fraud_suspected" },
  { responseCode: "43204", declineCode: "fraud_suspected" },
  { responseCode: "43205", declineCode: "fraud_suspected" },
  { responseCode: "43206", declineCode: "fraud_suspected" },
  { responseCode: "43301", declineCode: "fraud_suspected" },
  { responseCode: "20151", declineCode: "authentication_required" },
  { responseCode: "20154", declineCode: "authentication_required" },
  { responseCode: "43401", declineCode: "authentication_required" },
  { responseCode: "20022", declineCode: "processing_error" },
  { responseCode: "20068", declineCode: "processing_error" },
  { responseCode: "20091", declineCode: "processing_error" },
  { responseCode: "20096", declineCode: "processing_error" },
  { responseCode: "20099", declineCode: "processing_error" },
  { responseCode: "20153", declineCode: "processing_error" },
  { responseCode: "20159", declineCode: "processing_error" },
  { responseCode: "50150", declineCode: "processing_error" },
  { responseCode: "50399", declineCode: "processing_error" }
]

const byResponseCode = new Map(checkoutDeclineTable.map((row) => [row.responseCode, row.declineCode]))

export const declineCodeFor = (responseCode: string): DeclineCode => byResponseCode.get(responseCode) ?? "generic_decline"
