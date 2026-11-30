import type { ConnectorError, DeclineCode, PaymentIntent } from "@zepay/domain"
import type { Tone } from "./tone.ts"
import { paymentTone } from "./tone.ts"

export interface PaymentStatus {
  readonly label: string
  readonly hint: string | undefined
  readonly tone: Tone
}

// The merchant-facing name of each decline code a provider can report.
export const declineReason: Record<DeclineCode, string> = {
  insufficient_funds: "Insufficient funds",
  do_not_honor: "Do not honor",
  expired_card: "Expired card",
  incorrect_cvc: "Incorrect CVC",
  fraud_suspected: "Fraud suspected",
  authentication_required: "Authentication required",
  card_not_supported: "Card not supported",
  currency_not_supported: "Currency not supported",
  limit_exceeded: "Limit exceeded",
  lost_or_stolen: "Lost or stolen card",
  processing_error: "Processing error",
  generic_decline: "Generic decline"
}

// A decline is the shopper's bank refusing the payment; every other connector
// error is a provider failure. CONTEXT.md keeps the two apart, and the console
// must not call a decline a failure.
const providerFailure = (error: ConnectorError): boolean => error._tag !== "ConnectorDeclined"

// The payment failed after provider failures, which is the public
// `all_connectors_failed` outcome: every attempt errored without a decline.
const failedAfterProviderFailures = (payment: PaymentIntent): boolean =>
  payment.attempts.length > 0 &&
  payment.attempts.every(
    (attempt) => attempt.result === "failed" && attempt.error !== undefined && providerFailure(attempt.error)
  )

export const paymentStatusOf = (payment: PaymentIntent): PaymentStatus => {
  if (payment.state === "requires_capture" && payment.fraud?.decision === "review") {
    return {
      label: "In review",
      hint: "Capture is held until you approve.",
      tone: "warn"
    }
  }
  if (payment.state === "failed" && payment.fraud?.decision === "block") {
    return {
      label: "Blocked",
      hint: `Fraud score ${payment.fraud.score}`,
      tone: "danger"
    }
  }
  if (payment.state !== "failed") {
    return {
      label: payment.state.replaceAll("_", " "),
      hint: undefined,
      tone: paymentTone[payment.state]
    }
  }
  const error = payment.attempts.at(-1)?.error
  if (error?._tag === "ConnectorDeclined") {
    return { label: "Declined", hint: declineReason[error.declineCode], tone: "danger" }
  }
  return failedAfterProviderFailures(payment)
    ? { label: "Failed", hint: "Providers unavailable", tone: "danger" }
    : { label: "Failed", hint: undefined, tone: "danger" }
}
