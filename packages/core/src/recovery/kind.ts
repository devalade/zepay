import type { ConnectorError, DeclineCode } from "@zepay/domain"

export type DeclineKind = "soft" | "hard"

/**
 * Whether a decline may succeed later without the shopper doing anything.
 * Exhaustive over the closed decline list: a new code breaks this function
 * instead of silently reading as recoverable.
 */
export const declineKind = (code: DeclineCode): DeclineKind => {
  switch (code) {
    case "insufficient_funds":
    case "processing_error":
    case "limit_exceeded":
    case "do_not_honor":
    case "generic_decline":
      return "soft"
    case "lost_or_stolen":
    case "fraud_suspected":
    case "expired_card":
    case "incorrect_cvc":
    case "card_not_supported":
    case "currency_not_supported":
    case "authentication_required":
      return "hard"
    default: {
      const unreachable: never = code
      return unreachable
    }
  }
}

const phoneFields = ["phoneNumber", "phone_number", "phone", "mobile", "mobileNumber"]

/**
 * Recovery classifies a connector answer, not only a decline code: a provider
 * that refuses the phone number will refuse it again, so that failure is hard.
 */
export const failureKind = (error: ConnectorError): DeclineKind | undefined => {
  switch (error._tag) {
    case "ConnectorDeclined":
      return declineKind(error.declineCode)
    case "ConnectorInvalidRequest":
      return error.field !== undefined &&
        phoneFields.some((field) => field.toLowerCase() === error.field?.toLowerCase())
        ? "hard"
        : undefined
    case "ConnectorTimeout":
    case "ConnectorUnavailable":
    case "ConnectorRateLimited":
    case "ConnectorAuthFailed":
    case "ConnectorUnexpectedResponse":
      return undefined
    default: {
      const unreachable: never = error
      return unreachable
    }
  }
}

export const declineCodeOf = (error: ConnectorError): DeclineCode | undefined =>
  error._tag === "ConnectorDeclined" ? error.declineCode : undefined

/**
 * A processing error or a generic decline may belong to the provider account
 * itself, so its retry is sent elsewhere when another account is eligible.
 */
export const prefersDifferentAccount = (code: DeclineCode): boolean =>
  code === "processing_error" || code === "generic_decline"
