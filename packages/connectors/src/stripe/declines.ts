import type { DeclineCode } from "@zepay/domain"

/**
 * Every Stripe `decline_code` and card-error `code` this adapter maps. Stripe
 * advises presenting lost, stolen and restricted cards as a generic decline, so
 * those rows collapse into the domain's single `lost_or_stolen`.
 *
 * The table is the whole contract: a row here is one behavior, one test.
 */
export const stripeDeclineTable: ReadonlyMap<string, DeclineCode> = new Map([
  ["insufficient_funds", "insufficient_funds"],
  ["do_not_honor", "do_not_honor"],
  ["do_not_try_again", "do_not_honor"],
  ["call_issuer", "do_not_honor"],
  ["expired_card", "expired_card"],
  ["incorrect_cvc", "incorrect_cvc"],
  ["invalid_cvc", "incorrect_cvc"],
  ["fraudulent", "fraud_suspected"],
  ["authentication_required", "authentication_required"],
  ["authentication_not_handled", "authentication_required"],
  ["card_not_supported", "card_not_supported"],
  ["currency_not_supported", "currency_not_supported"],
  ["card_velocity_exceeded", "limit_exceeded"],
  ["withdrawal_count_limit_exceeded", "limit_exceeded"],
  ["processing_error", "processing_error"],
  ["try_again_later", "processing_error"],
  ["reenter_transaction", "processing_error"],
  ["issuer_not_available", "processing_error"],
  ["lost_card", "lost_or_stolen"],
  ["stolen_card", "lost_or_stolen"],
  ["lost_or_stolen_card", "lost_or_stolen"],
  ["pickup_card", "lost_or_stolen"],
  ["restricted_card", "lost_or_stolen"],
  ["expired_or_canceled_card", "expired_card"],
  ["declined", "generic_decline"]
])

export const defaultDeclineCode: DeclineCode = "generic_decline"

/**
 * `card_declined` is Stripe's umbrella code and carries the detail in
 * `decline_code`, so it collapses to the domain default rather than inventing
 * a reason.
 */
export const declineCodeOf = (raw: string | null | undefined): DeclineCode =>
  raw === null || raw === undefined ? defaultDeclineCode : (stripeDeclineTable.get(raw) ?? defaultDeclineCode)
