import type { ApiErrorTag, RequestFailureReason } from "@zepay/sdk/effect"
import { Option } from "effect"
import type { ZepayFailure } from "@zepay/sdk/effect"

export interface FailureCopy {
  readonly title: string
  readonly action: string
}

// One row per tag of the API's closed error union. The record is typed, so a
// tag the API adds fails the build here instead of falling through to a
// generic message.
export const apiFailureCopy: Record<ApiErrorTag, FailureCopy> = {
  ConnectorDeclined: {
    title: "The payment was declined",
    action: "Read the decline reason before you retry. Another provider account may approve the same payment."
  },
  ConnectorTimeout: {
    title: "The provider did not answer in time",
    action: "Try again. Routing moves the payment to the next provider account."
  },
  ConnectorUnavailable: {
    title: "The provider is unavailable",
    action: "Try again later, or turn the account off so routing stops using it."
  },
  ConnectorRateLimited: {
    title: "The provider is limiting requests",
    action: "Wait a few minutes, then try again. A second account shares the load."
  },
  ConnectorAuthFailed: {
    title: "The provider did not accept the account's keys",
    action: "Update the account's keys on the Providers page, then test it."
  },
  ConnectorInvalidRequest: {
    title: "The provider rejected this payment",
    action: "Fix the field named in the message, then try the payment again."
  },
  ConnectorUnexpectedResponse: {
    title: "The provider gave an unexpected answer",
    action: "Try once more. If it happens again, check the provider's own dashboard."
  },
  InvalidTransition: {
    title: "This payment has already moved on",
    action: "Reload the payment to see where it is now."
  },
  IdempotencyConflict: {
    title: "That idempotency key was already used",
    action: "Send the request again with a new idempotency key."
  },
  AmountExceedsCapturable: {
    title: "The capture is larger than the authorized amount",
    action: "Capture the authorized amount or less."
  },
  PaymentNotFound: {
    title: "That payment does not exist",
    action: "Check the id, or pick a payment from the list."
  },
  NoEligibleConnector: {
    title: "No provider account can take this payment",
    action: "Turn on a provider account that supports this currency, method and country."
  },
  AllConnectorsFailed: {
    title: "Every provider attempt failed",
    action: "Open the attempt timeline and fix the accounts that failed."
  },
  PaymentBlocked: {
    title: "The fraud check blocked this payment",
    action: "Review the reasons on the payment, then adjust the fraud rules if the block was wrong."
  },
  VaultTokenInvalid: {
    title: "The card token is not valid",
    action: "Ask the shopper to enter the card again."
  },
  MerchantNotFound: {
    title: "This merchant does not exist",
    action: "Sign in with a merchant secret key."
  },
  Unauthorized: {
    title: "The key is missing or not valid",
    action: "Paste a valid merchant secret key on the sign-in screen, then reload."
  },
  Forbidden: {
    title: "This key cannot do that",
    action: "Use a merchant secret key."
  },
  ConfirmationRequired: {
    title: "This needs the code we email you",
    action: "Try again, then type the code."
  },
  ConfirmationCodeInvalid: {
    title: "That code is wrong or has expired",
    action: "Check the latest email, or ask for a new code."
  },
  ValidationFailed: {
    title: "Some details are not valid",
    action: "Fix the fields named in the message, then try again."
  },
  SubscriptionNotFound: {
    title: "The subscription was not found",
    action: "Reload the list. A subscription removed elsewhere no longer opens."
  },
  InvalidSubscriptionTransition: {
    title: "The subscription cannot make that change",
    action: "Reload the page to see the current subscription state."
  },
  SubscriptionLinkInvalid: {
    title: "The subscriber link is not valid",
    action: "Send the subscriber a fresh renewal link from the subscription."
  },
  EmailUnavailable: {
    title: "We couldn't send the email",
    action: "Try again in a minute."
  },
  RateLimited: {
    title: "Too many requests for this merchant",
    action: "Wait a moment, then try again."
  },
  ProductNotFound: {
    title: "That product does not exist",
    action: "Check the id, or pick a product from the list."
  },
  PriceNotFound: {
    title: "That price does not exist",
    action: "Check the id, or pick a price on the product."
  },
  CurrencyNotOffered: {
    title: "This price is not offered in that currency",
    action: "Set a currency price, or turn conversion on, then try again."
  },
  RatesUnavailable: {
    title: "No live exchange rate is available",
    action: "Try again in a few minutes. A seller-set currency price does not need a rate."
  },
  ImageTooLarge: {
    title: "That picture is too large",
    action: "Pick a picture under 5 MB."
  },
  ImageTypeNotAllowed: {
    title: "That file is not a picture Zepay can show",
    action: "Upload a JPEG, PNG or WebP picture."
  },
  CheckoutSessionNotFound: {
    title: "That checkout link is not valid",
    action: "Ask the shopper to open the link again, or send a new one."
  },
  CheckoutSessionExpired: {
    title: "That checkout link has expired",
    action: "Send the shopper a new payment link."
  },
  ConnectorAccountInUse: {
    title: "That account has taken money",
    action: "Turn it off instead of removing it."
  },
  CheckoutLinkInvalid: {
    title: "That checkout link does not work anymore",
    action: "Go back to the shop and start again."
  },
  ReconciliationMismatchNotFound: {
    title: "That difference is no longer here",
    action: "Reload the reconciliation page to see the current list."
  },
  PayoutNotFound: {
    title: "That payout does not exist",
    action: "Check the id, or pick a payout from the list."
  },
  RecipientNotFound: {
    title: "That wallet was not found",
    action: "Check the phone number and network, then send the payout again."
  },
  InsufficientProviderBalance: {
    title: "The provider account is short of funds",
    action: "Top up that provider balance, or turn on another account that can pay."
  },
  PayoutLimitExceeded: {
    title: "The provider will not move that amount",
    action: "Send a smaller payout, or split it into several."
  },
  PayoutNotAllowed: {
    title: "That provider account cannot send payouts",
    action: "Turn on an account that allows payouts, or ask the provider to enable them."
  },
  PayoutRejected: {
    title: "The provider rejected this payout",
    action: "Open the payout's attempts to read the provider's reason, then try again."
  },
  WebhookEndpointNotFound: {
    title: "That webhook endpoint does not exist",
    action: "Reload the Webhooks page and pick an endpoint from the list."
  },
  WebhookDeliveryNotFound: {
    title: "That webhook delivery does not exist",
    action: "Reload the endpoint to see its latest deliveries."
  },
  WebhookDeliveryNotReplayable: {
    title: "That delivery cannot be replayed",
    action: "A delivery that already succeeded is not sent again."
  },
  InternalError: {
    title: "Something on our side failed",
    action: "Try again. If it keeps failing, quote the trace id."
  }
}

export const requestFailureCopy: Record<RequestFailureReason, FailureCopy> = {
  transport: {
    title: "We could not reach Zepay",
    action: "Check the connection, then try again."
  },
  encode: {
    title: "The request could not be sent",
    action: "Reload the page, then try again."
  },
  invalid_url: {
    title: "The console cannot reach Zepay",
    action: "Tell the platform operator."
  },
  status: {
    title: "Zepay gave an unexpected answer",
    action: "Try again. If it repeats, tell the platform operator."
  },
  decode: {
    title: "Zepay's answer could not be read",
    action: "Try again. If it repeats, tell the platform operator."
  },
  schema: {
    title: "Zepay's answer could not be read",
    action: "Try again. If it repeats, tell the platform operator."
  }
}

export interface FailureDescription extends FailureCopy {
  readonly detail: string
  readonly code: string | undefined
  readonly traceId: string | undefined
  readonly retryable: boolean
}

const tagsOf = (failure: ZepayFailure): string => {
  if (failure._tag === "ApiError") {
    const decline = Option.getOrUndefined(failure.declineCode)
    return [
      failure.code,
      decline === undefined ? undefined : `decline ${decline}`,
      Option.getOrUndefined(failure.attemptId) === undefined ? undefined : `attempt ${Option.getOrUndefined(failure.attemptId)}`
    ]
      .filter((part): part is string => part !== undefined)
      .join(" · ")
  }
  return `request_${failure.reason}`
}

// The demo refuses what it cannot do with two sentences: the limit, then the
// way out. Trying again would never help, so its own words replace the copy.
const demoLimit = /^(The demo [^.]+)\. (.+)$/u

export const describeFailure = (failure: ZepayFailure): FailureDescription => {
  const [, limit, wayOut] = failure._tag === "RequestFailed" ? (demoLimit.exec(failure.message) ?? []) : []
  if (limit !== undefined && wayOut !== undefined) {
    return { title: limit, action: wayOut, detail: failure.message, code: undefined, traceId: undefined, retryable: false }
  }
  const copy = failure._tag === "ApiError" ? apiFailureCopy[failure.type] : requestFailureCopy[failure.reason]
  return {
    title: copy.title,
    action: copy.action,
    detail: failure.message,
    code: tagsOf(failure),
    traceId: failure._tag === "ApiError" ? failure.traceId : undefined,
    retryable: failure._tag === "ApiError" ? failure.retryable : failure.reason === "transport"
  }
}
