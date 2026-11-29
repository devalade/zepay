import { ApiError, RequestFailed } from "@zepay/sdk"
import type { ApiErrorTag, RequestFailureReason } from "@zepay/sdk"
import type { ConnectorError, DeclineCode } from "@zepay/domain"
import { Option, Schema } from "effect"

export class BadPaymentLink extends Schema.TaggedError<BadPaymentLink>()("BadPaymentLink", {}) {}

// The page itself is misconfigured, not the payment: the build baked a key that
// is not publishable, or no key at all. Nothing is sent and no card is asked
// for, because a secret key must never travel to a browser.
export class CheckoutNotConfigured extends Schema.TaggedError<CheckoutNotConfigured>()(
  "CheckoutNotConfigured",
  { detail: Schema.String }
) {}

export const CheckoutFailure = Schema.Union([ApiError, RequestFailed, BadPaymentLink, CheckoutNotConfigured])

export type CheckoutFailure = ApiError | RequestFailed | BadPaymentLink | CheckoutNotConfigured

export type NextStep = "retry" | "check_status" | "new_link" | "none"

export const stepLabel = (step: NextStep): string => {
  switch (step) {
    case "retry":
      return "Try again"
    case "check_status":
      return "Check payment status"
    case "new_link":
    case "none":
      return ""
    default:
      return assertNever(step)
  }
}

const assertNever = (value: never): never => value

const fallbackDecline: DeclineCode = "generic_decline"

export interface Guidance {
  readonly title: string
  readonly body: string
  readonly next: NextStep
  readonly advice: string
}

export type Stage = "load" | "confirm" | "refresh"

interface DeclineCopy {
  readonly title: string
  readonly body: (currency: string | undefined) => string
  readonly advice: string
}

const declineTable: Record<DeclineCode, DeclineCopy> = {
  insufficient_funds: {
    title: "Not enough funds on this card",
    body: () => "Your bank declined the payment because the card does not have enough funds.",
    advice: "Try another card. Ask the merchant for a new payment link."
  },
  do_not_honor: {
    title: "Card declined by your bank",
    body: () => "Your bank declined this card without giving a reason.",
    advice: "Call the number on the back of your card, or ask the merchant for a new link to pay with another card."
  },
  expired_card: {
    title: "This card has expired",
    body: () => "Your bank declined the payment because the card is past its expiry date.",
    advice: "Use a card with a later expiry date."
  },
  incorrect_cvc: {
    title: "Security code does not match",
    body: () => "The three or four digit code you entered is not the one your bank has for this card.",
    advice: "Check the code on the card, then ask the merchant for a new payment link."
  },
  fraud_suspected: {
    title: "Card held for a fraud check",
    body: () => "Your bank flagged this payment as a possible fraud and stopped it.",
    advice: "Call your bank before trying again."
  },
  authentication_required: {
    title: "Your bank needs to verify you",
    body: () => "Your bank asked for an extra verification step that this payment could not complete.",
    advice: "Ask the merchant for a new payment link, then finish the verification step when your bank asks."
  },
  card_not_supported: {
    title: "This card type is not accepted",
    body: () => "The card's network does not support this kind of payment.",
    advice: "Use a different card."
  },
  currency_not_supported: {
    title: "This card cannot be charged in this currency",
    body: (currency) =>
      currency === undefined
        ? "The card cannot be charged in the currency of this payment."
        : `The card cannot be charged in ${currency}.`,
    advice: "Use a card that supports this currency."
  },
  limit_exceeded: {
    title: "Card limit reached",
    body: () => "This card has reached a spending limit your bank set.",
    advice: "Pay with another card, or ask your bank to raise the limit."
  },
  lost_or_stolen: {
    title: "This card is blocked",
    body: () => "Your bank has blocked this card, usually because it was reported lost or stolen.",
    advice: "Use another card."
  },
  processing_error: {
    title: "Your bank could not process the payment",
    body: () => "Your bank had a temporary problem while answering this payment.",
    advice: "Ask the merchant for a new payment link and try again."
  },
  generic_decline: {
    title: "Payment declined",
    body: () => "Your bank declined this card.",
    advice: "Try another card, or call your bank."
  }
}

export const declineGuidance = (code: DeclineCode, currency: string | undefined): Guidance => {
  const copy = declineTable[code]
  return { title: copy.title, body: copy.body(currency), next: "new_link", advice: copy.advice }
}

interface TagCopy {
  readonly title: string
  readonly body: string
  readonly advice: string
  readonly next: NextStep
}

const tagTable: Record<ApiErrorTag, TagCopy> = {
  ConnectorDeclined: {
    title: "Payment declined",
    body: "Your bank declined this card.",
    advice: "Try another card, or call your bank.",
    next: "new_link"
  },
  ConnectorTimeout: {
    title: "Your bank did not answer in time",
    body: "The payment reached your bank but the answer did not come back in time.",
    advice: "Check the payment status before trying again.",
    next: "check_status"
  },
  ConnectorUnavailable: {
    title: "Your bank is temporarily unavailable",
    body: "The connection to your bank failed before the payment was confirmed.",
    advice: "Check the payment status in a moment.",
    next: "check_status"
  },
  ConnectorRateLimited: {
    title: "Your bank is rate limiting requests",
    body: "Too many payment attempts reached your bank in a short time.",
    advice: "Wait a moment, then check the payment status.",
    next: "check_status"
  },
  ConnectorAuthFailed: {
    title: "The merchant's provider rejected the connection",
    body: "This is a setup problem on the merchant's side, not a problem with your card.",
    advice: "Contact the merchant and give them the reference below.",
    next: "none"
  },
  ConnectorInvalidRequest: {
    title: "The provider rejected the payment request",
    body: "The payment was stopped before it reached your bank. This is a setup problem on the merchant's side.",
    advice: "Contact the merchant and give them the reference below.",
    next: "none"
  },
  ConnectorUnexpectedResponse: {
    title: "The provider returned an unexpected answer",
    body: "The provider answered with something this checkout could not read, so the payment is unconfirmed.",
    advice: "Check the payment status before trying again.",
    next: "check_status"
  },
  InvalidTransition: {
    title: "This payment has already moved on",
    body: "The link was used before, or the payment was cancelled or expired.",
    advice: "Check the payment status to see where it ended.",
    next: "check_status"
  },
  IdempotencyConflict: {
    title: "This payment has already moved on",
    body: "A payment attempt was already made with this link and a different request.",
    advice: "Check the payment status to see where it ended.",
    next: "check_status"
  },
  AmountExceedsCapturable: {
    title: "This payment cannot be completed as requested",
    body: "The amount does not match what the merchant can charge on this payment.",
    advice: "Contact the merchant and give them the reference below.",
    next: "none"
  },
  PaymentNotFound: {
    title: "This payment link is not valid",
    body: "No payment matches this link. It may have been deleted or replaced.",
    advice: "Ask the merchant to send the link again.",
    next: "new_link"
  },
  NoEligibleConnector: {
    title: "No provider is available for this payment",
    body: "The merchant has no payment provider enabled for this amount and currency right now.",
    advice: "Contact the merchant and give them the reference below.",
    next: "none"
  },
  AllConnectorsFailed: {
    title: "The payment could not be completed",
    body: "Every payment provider the merchant uses refused this payment.",
    advice: "Ask the merchant for a new payment link to try another card.",
    next: "new_link"
  },
  VaultTokenInvalid: {
    title: "The card details could not be used",
    body: "The card was not accepted when it was stored, so the payment was not attempted.",
    advice: "Ask the merchant for a new payment link and enter the card again.",
    next: "new_link"
  },
  MerchantNotFound: {
    title: "This payment link is not valid",
    body: "The merchant account this link belongs to could not be found.",
    advice: "Ask the merchant to send the link again.",
    next: "new_link"
  },
  Unauthorized: {
    title: "This payment link is not valid",
    body: "The link is not authorised to read or pay this payment. It may have expired.",
    advice: "Ask the merchant to send the link again.",
    next: "new_link"
  },
  Forbidden: {
    title: "This payment link is not valid",
    body: "The link is not allowed to read or pay this payment.",
    advice: "Ask the merchant to send the link again.",
    next: "new_link"
  },
  ValidationFailed: {
    title: "This payment is missing a detail",
    body: "The payment does not carry everything a provider needs before a card can be charged.",
    advice: "Ask the merchant for a new payment link.",
    next: "new_link"
  },
  RateLimited: {
    title: "Too many attempts",
    body: "This checkout sent too many requests in a short time and Zepay stopped them.",
    advice: "Wait a moment, then try again.",
    next: "retry"
  },
  InternalError: {
    title: "Zepay could not complete this payment",
    body: "An internal fault stopped the request. Your bank was not charged by this attempt.",
    advice: "Check the payment status before trying again.",
    next: "check_status"
  }
}

const reasonCopy: Record<RequestFailureReason, TagCopy> = {
  transport: {
    title: "Zepay could not be reached",
    body: "The request left this page but no answer came back. The payment may or may not have reached us.",
    advice: "Check your connection and the payment status before trying again.",
    next: "retry"
  },
  encode: {
    title: "The request could not be sent",
    body: "This page could not prepare the request in the form Zepay expects.",
    advice: "Check the payment status before trying again.",
    next: "check_status"
  },
  invalid_url: {
    title: "The payment service address is wrong",
    body: "The checkout is pointed at an address that Zepay does not accept.",
    advice: "Contact the merchant and give them the reference below.",
    next: "none"
  },
  status: {
    title: "Zepay refused the request",
    body: "The payment service answered with an error this page does not recognise.",
    advice: "Check the payment status before trying again.",
    next: "check_status"
  },
  decode: {
    title: "Zepay's answer could not be read",
    body: "The payment service answered, but not in a shape this checkout understands.",
    advice: "Check the payment status before trying again.",
    next: "check_status"
  },
  schema: {
    title: "Zepay's answer could not be read",
    body: "The payment service answered with details this checkout does not understand.",
    advice: "Check the payment status before trying again.",
    next: "check_status"
  }
}

const withStage = (copy: TagCopy, stage: Stage): Guidance => {
  const next = copy.next === "retry" && stage !== "load" ? "check_status" : copy.next
  return { title: copy.title, body: copy.body, advice: copy.advice, next }
}

// A payment route that is rate limited never reached a provider, so the
// customer can send it again; anything else that may have been applied is
// checked before it is retried.
const fromTable = (copy: TagCopy): Guidance => ({
  title: copy.title,
  body: copy.body,
  advice: copy.advice,
  next: copy.next
})

export const failureGuidance = (
  failure: CheckoutFailure,
  stage: Stage,
  currency: string | undefined
): Guidance => {
  switch (failure._tag) {
    case "ApiError":
      return failure.type === "ConnectorDeclined"
        ? declineGuidance(Option.getOrElse(failure.declineCode, () => fallbackDecline), currency)
        : fromTable(tagTable[failure.type])
    case "RequestFailed":
      return withStage(reasonCopy[failure.reason], stage)
    case "BadPaymentLink":
      return {
        title: "This payment link is not valid",
        body: "The link does not carry a payment reference this checkout can read.",
        advice: "Open the link the merchant sent you, or ask them to send it again.",
        next: "new_link"
      }
    case "CheckoutNotConfigured":
      return {
        title: "This checkout is not configured",
        body: failure.detail,
        advice: "Contact the merchant and give them the reference below. No card details were sent.",
        next: "none"
      }
    default:
      return assertNever(failure)
  }
}

export const attemptGuidance = (error: ConnectorError, currency: string | undefined): Guidance => {
  switch (error._tag) {
    case "ConnectorDeclined":
      return declineGuidance(error.declineCode, currency)
    case "ConnectorTimeout":
      return withStage(tagTable.ConnectorTimeout, "confirm")
    case "ConnectorUnavailable":
      return withStage(tagTable.ConnectorUnavailable, "confirm")
    case "ConnectorRateLimited":
      return withStage(tagTable.ConnectorRateLimited, "confirm")
    case "ConnectorAuthFailed":
      return withStage(tagTable.ConnectorAuthFailed, "confirm")
    case "ConnectorInvalidRequest":
      return withStage(tagTable.ConnectorInvalidRequest, "confirm")
    case "ConnectorUnexpectedResponse":
      return withStage(tagTable.ConnectorUnexpectedResponse, "confirm")
    default:
      return assertNever(error)
  }
}
