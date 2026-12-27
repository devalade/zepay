export const docsUrl = "https://zepay.zecreator.com/docs/errors"

/** What to do about each error the API can answer. Said after the API's own sentence. */
const apiAdvice = {
  payment_declined: "Ask the shopper to pay another way.",
  connector_timeout: "Check the record before you try again; the provider may still finish it.",
  connector_unavailable: "Try again in a few minutes, or turn on a second provider.",
  connector_rate_limited: "Try again in a minute.",
  connector_auth_failed: "Open Providers in the console and paste that provider's keys again.",
  connector_invalid_request: "Open the payment in the console to see what the provider refused.",
  connector_unexpected_response: "Try again, and contact support with the trace ID if it continues.",
  invalid_transition: "Read it again to see its state before you change it.",
  idempotency_conflict: "Use a new idempotency key for a different request.",
  amount_exceeds_capturable: "Capture that amount or less.",
  payment_not_found: "Check the ID, and that the key is for the same mode, test or live.",
  no_eligible_connector: "Open Providers in the console and turn on one that supports this method, currency and country.",
  all_connectors_failed: "Try again later; the payment lists what each provider answered.",
  payment_blocked: "Review your fraud rules in the console if this shopper is genuine.",
  vault_token_invalid: "Ask the shopper to enter the card again.",
  merchant_not_found: "Create a new secret key in the console.",
  unauthorized: "Copy your secret key again from Developers in the console, into ZEPAY_SECRET_KEY.",
  forbidden: "Use a secret key, which starts with sk_test_ or sk_live_.",
  confirmation_required: "Only a signed-in browser gets this. Call Zepay with a secret key.",
  confirmation_code_invalid: "Type the code from the latest email, or ask for a new one.",
  validation_failed: "Fix the fields named here and send it again.",
  rate_limited: "Slow down and try again in a moment.",
  product_not_found: "Check the ID in Products in the console.",
  price_not_found: "Add a price to the product, or check the price ID.",
  currency_not_offered: "Add an amount in that currency to the price.",
  rates_unavailable: "Try again later, or set an amount in that currency.",
  image_too_large: "Send a smaller picture.",
  image_type_not_allowed: "Send a JPEG, PNG or WebP picture.",
  subscription_not_found: "Check the ID in Subscriptions in the console.",
  invalid_subscription_transition: "Read the subscription to see its state before you change it.",
  subscription_link_invalid: "Send the subscriber a new link.",
  email_unavailable: "Try again in a few minutes.",
  checkout_session_not_found: "Make a new checkout.",
  checkout_session_expired: "Make a new checkout.",
  checkout_link_invalid: "Make a new checkout.",
  connector_account_in_use: "",
  reconciliation_mismatch_not_found: "Check the ID in Payouts in the console.",
  payout_not_found: "Check the ID in Payouts in the console.",
  recipient_not_found: "Check the phone number, the network and the country.",
  insufficient_provider_balance: "Add money to your account at the provider, then send it again.",
  payout_limit_exceeded: "Send a different amount, or split it.",
  payouts_not_allowed: "Ask the provider to turn on payouts for your account.",
  payout_rejected: "Check the recipient, then send a new payout.",
  webhook_endpoint_not_found: "Check the ID in Developers in the console.",
  webhook_delivery_not_found: "Check the ID in Developers in the console.",
  webhook_delivery_not_replayable: "",
  internal_error: "Try again, and contact support with the trace ID if it continues."
} as const

/** Problems the SDK finds itself, before or after it talks to the API. */
const sdkCodes = [
  "secret_key_missing",
  "secret_key_invalid",
  "secret_key_in_browser",
  "webhook_secret_missing",
  "webhook_signature_invalid",
  "webhook_handler_failed",
  "network_error",
  "timeout",
  "aborted",
  "unexpected_response"
] as const

type ApiErrorCode = keyof typeof apiAdvice

/** Every code `error.code` can be. */
export type ZepayErrorCode = ApiErrorCode | (typeof sdkCodes)[number]

export const apiErrorCodes: ReadonlySet<string> = new Set(Object.keys(apiAdvice))

const isApiErrorCode = (code: string): code is ApiErrorCode => apiErrorCodes.has(code)

export interface ZepayErrorDetails {
  readonly code: ZepayErrorCode
  readonly message: string
  readonly status?: number | undefined
  readonly traceId?: string | undefined
  readonly docUrl?: string | undefined
  readonly declineCode?: string | undefined
  readonly retryable?: boolean | undefined
  readonly cause?: unknown
}

/** The one error this SDK gives. Look at `code` to know what happened. */
export class ZepayError extends Error {
  override readonly name = "ZepayError"
  /** What happened, as a stable name. */
  readonly code: ZepayErrorCode
  /** The HTTP status, when the API answered. */
  readonly status: number | undefined
  /** Give this to support. */
  readonly traceId: string | undefined
  /** A page that explains this code. */
  readonly docUrl: string
  /** Why the bank or network refused, when `code` is `payment_declined`. */
  readonly declineCode: string | undefined
  /** True when the same call may work later. The SDK has already tried again. */
  readonly retryable: boolean

  constructor(details: ZepayErrorDetails) {
    super(details.message, details.cause === undefined ? undefined : { cause: details.cause })
    this.code = details.code
    this.status = details.status
    this.traceId = details.traceId
    this.docUrl = details.docUrl ?? docsUrl
    this.declineCode = details.declineCode
    this.retryable = details.retryable ?? false
  }
}

/** Narrows a caught value, so `error.code` completes in the editor. */
export const isZepayError = (error: unknown): error is ZepayError =>
  typeof error === "object" && error !== null && "name" in error && error.name === "ZepayError" && "code" in error

export interface ApiFailure {
  readonly code: string
  readonly message: string
  readonly retryable: boolean
  readonly declineCode: string | undefined
  readonly traceId: string | undefined
  readonly docUrl: string | undefined
}

export const apiError = (failure: ApiFailure, status: number | undefined): ZepayError => {
  const { code, message, ...rest } = failure
  return isApiErrorCode(code)
    ? new ZepayError({ ...rest, status, code, message: `${message} ${apiAdvice[code]}`.trim() })
    : new ZepayError({
        ...rest,
        status,
        code: "unexpected_response",
        message: `${message} (${code}) Update @zepay/sdk to get this error by its own code.`
      })
}
