import type { ApiErrorTag, RequestFailureReason } from "@zepay/sdk"
import { Option } from "effect"
import type { ZepayFailure } from "#sdk/Zepay"

export interface FailureCopy {
  readonly title: string
  readonly action: string
}

// One row per tag of the API's closed error union. The record is typed, so a
// tag the API adds fails the build here instead of falling through to a
// generic message.
export const apiFailureCopy: Record<ApiErrorTag, FailureCopy> = {
  ConnectorDeclined: {
    title: "The provider declined the payment",
    action: "Read the decline code before retrying. Another provider may authorize the same payment."
  },
  ConnectorTimeout: {
    title: "The provider did not answer in time",
    action: "Retry. Routing fails over to the next eligible provider account on a timeout."
  },
  ConnectorUnavailable: {
    title: "The provider is unavailable",
    action: "Retry later, or disable the provider account so routing stops selecting it."
  },
  ConnectorRateLimited: {
    title: "The provider is rate-limiting this account",
    action: "Wait out the retry window, then retry. Add a second account to spread the load."
  },
  ConnectorAuthFailed: {
    title: "The provider rejected the stored credentials",
    action: "Update the provider account's credentials on the Providers page, then test the account."
  },
  ConnectorInvalidRequest: {
    title: "The provider rejected the request",
    action: "Fix the field named in the message, then retry the payment."
  },
  ConnectorUnexpectedResponse: {
    title: "The provider returned an unexpected response",
    action: "Retry once. If it repeats, open the trace in the provider's own dashboard."
  },
  InvalidTransition: {
    title: "That state change is not allowed",
    action: "Reload the payment. Its state moved on since this page loaded."
  },
  IdempotencyConflict: {
    title: "This idempotency key was already used for another request",
    action: "Send the request again with a new idempotency key."
  },
  AmountExceedsCapturable: {
    title: "The capture is larger than the authorized amount",
    action: "Capture the authorized amount or less. Read the remaining capturable from the payment."
  },
  PaymentNotFound: {
    title: "That payment does not exist",
    action: "Check the id, or pick a payment from the list."
  },
  NoEligibleConnector: {
    title: "No provider account is eligible for this payment",
    action: "Enable a provider account, or widen the routing rules for this currency, method and country."
  },
  AllConnectorsFailed: {
    title: "Every provider attempt failed",
    action: "Open the attempt timeline, fix the provider accounts that failed, then retry."
  },
  VaultTokenInvalid: {
    title: "The card token is invalid or expired",
    action: "Collect the card again to mint a fresh token."
  },
  MerchantNotFound: {
    title: "This key's merchant does not exist",
    action: "Sign in with a merchant secret key, or create the merchant first."
  },
  Unauthorized: {
    title: "The API key is missing or invalid",
    action: "Paste a valid merchant secret key on the sign-in screen, then reload."
  },
  Forbidden: {
    title: "This key cannot perform that action",
    action: "Use a merchant secret key. A publishable key only mints tokens."
  },
  ValidationFailed: {
    title: "The request did not validate",
    action: "Fix the named issues, then submit again."
  },
  RateLimited: {
    title: "This merchant is rate-limited",
    action: "Wait a moment, then retry. The retry window is in the response headers."
  },
  InternalError: {
    title: "The API failed on its own side",
    action: "Retry. Quote the trace id if it repeats."
  }
}

export const requestFailureCopy: Record<RequestFailureReason, FailureCopy> = {
  transport: {
    title: "The request never reached the API",
    action: "Check the network, then retry."
  },
  encode: {
    title: "The request body could not be encoded",
    action: "Report this. The typed client produced a value outside its own schema."
  },
  invalid_url: {
    title: "The API base URL is invalid",
    action: "Set VITE_ZEPAY_BASE_URL to an absolute URL."
  },
  status: {
    title: "The API answered with an unexpected status",
    action: "Retry. If it repeats, check that the console and the API are on the same version."
  },
  decode: {
    title: "The response body was empty or unreadable",
    action: "Retry. If it repeats, the SDK and the API disagree on the response."
  },
  schema: {
    title: "The response did not match the API schema",
    action: "Reload the page. If it repeats, the SDK and the API are on different versions."
  }
}

export interface FailureDescription extends FailureCopy {
  readonly detail: string
  readonly code: string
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

export const describeFailure = (failure: ZepayFailure): FailureDescription => {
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
