import { ApiError, RequestFailed } from "@zepay/sdk/effect"
import type { ApiErrorTag, RequestFailureReason } from "@zepay/sdk/effect"
import type { ConnectorError, DeclineCode, PaymentMethod } from "@zepay/domain"
import { Option, Schema } from "effect"
import { networkName } from "./method.ts"

export class BadPaymentLink extends Schema.TaggedError<BadPaymentLink>()("BadPaymentLink", {}) {}

export const CheckoutFailure = Schema.Union([ApiError, RequestFailed, BadPaymentLink])

export type CheckoutFailure = ApiError | RequestFailed | BadPaymentLink

export type NextStep = "retry" | "check_status" | "new_link" | "none"

const assertNever = (value: never): never => value

const fallbackDecline: DeclineCode = "generic_decline"

export interface Guidance {
  readonly title: string
  readonly body: string
  readonly next: NextStep
  readonly advice: string
}

/** Stopped by Zepay's own fraud check, so trying the same thing again cannot help. */
export const isBlocked = (failure: CheckoutFailure | undefined): boolean => failure?._tag === "ApiError" && failure.type === "PaymentBlocked"

export const unchargedAdvice = "You were not charged. Try again, or pay another way."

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
    advice: "Try another card. Ask the seller for a new payment link."
  },
  do_not_honor: {
    title: "Card declined by your bank",
    body: () => "Your bank declined this card without giving a reason.",
    advice: "Call the number on the back of your card, or ask the seller for a new link to pay with another card."
  },
  expired_card: {
    title: "This card has expired",
    body: () => "Your bank declined the payment because the card is past its expiry date.",
    advice: "Use a card with a later expiry date."
  },
  incorrect_cvc: {
    title: "Security code does not match",
    body: () => "The three or four digit code you entered is not the one your bank has for this card.",
    advice: "Check the code on the card, then ask the seller for a new payment link."
  },
  fraud_suspected: {
    title: "Card held for a fraud check",
    body: () => "Your bank flagged this payment as a possible fraud and stopped it.",
    advice: "Call your bank before trying again."
  },
  authentication_required: {
    title: "Your bank needs to verify you",
    body: () => "Your bank asked for an extra verification step that this payment could not complete.",
    advice: "Ask the seller for a new payment link, then finish the verification step when your bank asks."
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
    advice: "Ask the seller for a new payment link and try again."
  },
  generic_decline: {
    title: "Payment declined",
    body: () => "Your bank declined this card.",
    advice: "Try another card, or call your bank."
  }
}

/** What the shopper paid with, when it changes who said no. */
export type PaidWith = PaymentMethod | undefined

const mobileDecline = (code: DeclineCode, network: string): Guidance => ({
  title: code === "insufficient_funds" ? `Not enough money in this ${network} account` : `${network} refused the payment`,
  body: code === "insufficient_funds" ? "Add money to it, or use another account." : "The request may have been canceled or timed out on the phone.",
  advice: "Ask the seller for a new payment link.",
  next: "new_link"
})

export const declineGuidance = (code: DeclineCode, currency: string | undefined, paidWith?: PaidWith): Guidance => {
  if (paidWith?._tag === "mobile_money") {
    return mobileDecline(code, networkName(paidWith.provider))
  }
  const copy = declineTable[code]
  return { title: copy.title, body: copy.body(currency), next: "new_link", advice: copy.advice }
}

interface TagCopy {
  readonly title: string
  readonly body: string
  readonly advice: string
  readonly next: NextStep
}

const ourSide: TagCopy = {
  title: "Something on our side failed",
  body: "The payment did not go through and your bank was not charged by this attempt.",
  advice: "Check the payment before trying again.",
  next: "check_status"
}

const tagTable: Record<ApiErrorTag, TagCopy> = {
  CheckoutLinkInvalid: {
    title: "This link does not work",
    body: "It may have been copied in part, or replaced by a newer one.",
    advice: "Go back to the shop and start again.",
    next: "new_link"
  },
  ConnectorAccountInUse: {
    title: "The payment could not be started",
    body: "This is a setup problem on the seller's side, not a problem with your card.",
    advice: "Contact the seller and give them the trace ID.",
    next: "none"
  },
  PaymentBlocked: {
    title: "This payment could not be completed",
    body: "A security check stopped it before it reached your bank.",
    advice: "You were not charged. Pay another way, or contact the seller.",
    next: "new_link"
  },
  ConnectorDeclined: {
    title: "Payment declined",
    body: "Your bank declined this card.",
    advice: "Try another card, or call your bank.",
    next: "new_link"
  },
  ConnectorTimeout: {
    title: "Your bank did not answer in time",
    body: "The payment reached your bank but the answer did not come back in time.",
    advice: "Check the payment before trying again.",
    next: "check_status"
  },
  ConnectorUnavailable: {
    title: "Your bank is temporarily unavailable",
    body: "The connection to your bank failed before the payment was confirmed.",
    advice: "Check the payment in a moment.",
    next: "check_status"
  },
  ConnectorRateLimited: {
    title: "Your bank is busy",
    body: "Too many payment attempts reached your bank in a short time.",
    advice: "Wait a moment, then check the payment.",
    next: "check_status"
  },
  ConnectorAuthFailed: {
    title: "The seller's payment setup refused this payment",
    body: "This is a setup problem on the seller's side, not a problem with your card.",
    advice: "Contact the seller and give them the trace ID.",
    next: "none"
  },
  ConnectorInvalidRequest: {
    title: "The payment could not be started",
    body: "The payment was stopped before it reached your bank. This is a setup problem on the seller's side.",
    advice: "Contact the seller and give them the trace ID.",
    next: "none"
  },
  ConnectorUnexpectedResponse: {
    title: "We could not confirm this payment",
    body: "An unexpected answer came back from the payment service. Your bank may not have been charged.",
    advice: "Check the payment before trying again.",
    next: "check_status"
  },
  InvalidTransition: {
    title: "This payment has already moved on",
    body: "The link was used before, or the payment was cancelled or expired.",
    advice: "Check it to see where it ended.",
    next: "check_status"
  },
  IdempotencyConflict: {
    title: "This payment has already moved on",
    body: "This link was already used for a different payment.",
    advice: "Check it to see where it ended.",
    next: "check_status"
  },
  AmountExceedsCapturable: {
    title: "This payment cannot be completed as requested",
    body: "The amount does not match what the seller can charge on this payment.",
    advice: "Contact the seller and give them the trace ID.",
    next: "none"
  },
  PaymentNotFound: {
    title: "This payment link is not valid",
    body: "No payment matches this link. It may have been deleted or replaced.",
    advice: "Ask the seller to send the link again.",
    next: "new_link"
  },
  NoEligibleConnector: {
    title: "This payment cannot be taken right now",
    body: "The seller cannot take this payment in this currency right now.",
    advice: "Contact the seller and give them the trace ID.",
    next: "none"
  },
  AllConnectorsFailed: {
    title: "The payment could not be completed",
    body: "The seller's payment providers refused this payment.",
    advice: "Ask the seller for a new payment link to try another card.",
    next: "new_link"
  },
  VaultTokenInvalid: {
    title: "The card details could not be used",
    body: "The card was not accepted, so the payment was not attempted.",
    advice: "Ask the seller for a new payment link and enter the card again.",
    next: "new_link"
  },
  MerchantNotFound: {
    title: "This payment link is not valid",
    body: "The shop this link belongs to could not be found.",
    advice: "Ask the seller to send the link again.",
    next: "new_link"
  },
  Unauthorized: {
    title: "This payment link is not valid",
    body: "The link is not authorised to read or pay this payment. It may have expired.",
    advice: "Ask the seller to send the link again.",
    next: "new_link"
  },
  Forbidden: {
    title: "This payment link is not valid",
    body: "The link is not allowed to read or pay this payment.",
    advice: "Ask the seller to send the link again.",
    next: "new_link"
  },
  ConfirmationRequired: {
    title: "This payment link is not valid",
    body: "The link is not allowed to read or pay this payment.",
    advice: "Ask the seller to send the link again.",
    next: "new_link"
  },
  ConfirmationCodeInvalid: {
    title: "This payment link is not valid",
    body: "The link is not allowed to read or pay this payment.",
    advice: "Ask the seller to send the link again.",
    next: "new_link"
  },
  ValidationFailed: {
    title: "This payment is missing a detail",
    body: "The payment does not carry everything the seller needs before a card can be charged.",
    advice: "Ask the seller for a new payment link.",
    next: "new_link"
  },
  SubscriptionNotFound: {
    title: "This subscription could not be found",
    body: "No subscription matches this link. It may have been removed.",
    advice: "Ask the seller to send the link again.",
    next: "new_link"
  },
  InvalidSubscriptionTransition: {
    title: "This subscription cannot make that change",
    body: "The subscription has already ended, or the change is not available in its current state.",
    advice: "Reload the page to see the current state.",
    next: "check_status"
  },
  SubscriptionLinkInvalid: {
    title: "This subscription link is not valid",
    body: "The link is unknown or has expired.",
    advice: "Ask the seller to send the link again.",
    next: "new_link"
  },
  RateLimited: {
    title: "Too many attempts",
    body: "Too many attempts in a short time.",
    advice: "Wait a moment, then try again.",
    next: "retry"
  },
  ProductNotFound: {
    title: "This payment link is not valid",
    body: "No product matches this link. It may have been removed.",
    advice: "Ask the seller to send the link again.",
    next: "new_link"
  },
  PriceNotFound: {
    title: "This product is not for sale right now.",
    body: "It has no price you can pay at the moment.",
    advice: "Contact the seller.",
    next: "new_link"
  },
  CurrencyNotOffered: {
    title: "This currency is not accepted here",
    body: "The seller does not take payments in this currency.",
    advice: "Switch the currency on this page, or contact the seller.",
    next: "none"
  },
  RatesUnavailable: {
    title: "We could not show a price in this currency",
    body: "The exchange rate is not available right now.",
    advice: "Switch to a currency the seller set, or try again in a moment.",
    next: "retry"
  },
  ImageTooLarge: {
    title: "That picture is too large",
    body: "The picture is over the upload limit.",
    advice: "Choose a picture under 5 MB.",
    next: "new_link"
  },
  ImageTypeNotAllowed: {
    title: "That file is not a picture",
    body: "Only JPEG, PNG and WebP pictures are accepted.",
    advice: "Choose another file.",
    next: "new_link"
  },
  InternalError: ourSide,
  EmailUnavailable: {
    title: "We couldn't send the email",
    body: "The payment page could not send an email right now.",
    advice: "Try again in a minute.",
    next: "check_status"
  },
  CheckoutSessionNotFound: {
    title: "This payment link is not valid",
    body: "No open checkout matches this link. It may have been used or replaced.",
    advice: "Ask the seller for a new payment link.",
    next: "new_link"
  },
  CheckoutSessionExpired: {
    title: "This payment link has expired",
    body: "The link was only valid for a short time.",
    advice: "Ask the seller for a new payment link.",
    next: "new_link"
  },
  ReconciliationMismatchNotFound: ourSide,
  PayoutNotFound: ourSide,
  RecipientNotFound: ourSide,
  InsufficientProviderBalance: ourSide,
  PayoutLimitExceeded: ourSide,
  PayoutNotAllowed: ourSide,
  PayoutRejected: ourSide,
  WebhookEndpointNotFound: ourSide,
  WebhookDeliveryNotFound: ourSide,
  WebhookDeliveryNotReplayable: ourSide
}

const reasonCopy: Record<RequestFailureReason, TagCopy> = {
  transport: {
    title: "We could not reach the payment service",
    body: "The payment may or may not have gone through.",
    advice: "Check your connection and the payment before trying again.",
    next: "retry"
  },
  encode: {
    title: "We could not send this payment",
    body: "Something on this page stopped the payment from being sent.",
    advice: "Check the payment before trying again.",
    next: "check_status"
  },
  invalid_url: {
    title: "This payment link is not set up correctly",
    body: "The checkout cannot reach the payment service.",
    advice: "Contact the seller and give them the trace ID.",
    next: "none"
  },
  status: {
    title: "Something on our side failed",
    body: "The payment service answered with an error we did not expect.",
    advice: "Check the payment before trying again.",
    next: "check_status"
  },
  decode: {
    title: "We could not confirm this payment",
    body: "The payment service answered, but we could not read the answer.",
    advice: "Check the payment before trying again.",
    next: "check_status"
  },
  schema: {
    title: "We could not confirm this payment",
    body: "The payment service answered with details we could not read.",
    advice: "Check the payment before trying again.",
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
  currency: string | undefined,
  paidWith?: PaidWith
): Guidance => {
  switch (failure._tag) {
    case "ApiError":
      return failure.type === "ConnectorDeclined"
        ? declineGuidance(Option.getOrElse(failure.declineCode, () => fallbackDecline), currency, paidWith)
        : fromTable(tagTable[failure.type])
    case "RequestFailed":
      return withStage(reasonCopy[failure.reason], stage)
    case "BadPaymentLink":
      return {
        title: "This payment link is not valid",
        body: "This link does not point to a payment.",
        advice: "Open the link the seller sent you, or ask them to send it again.",
        next: "new_link"
      }
    default:
      return assertNever(failure)
  }
}

export const attemptGuidance = (error: ConnectorError, currency: string | undefined, paidWith?: PaidWith): Guidance => {
  switch (error._tag) {
    case "ConnectorDeclined":
      return declineGuidance(error.declineCode, currency, paidWith)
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
