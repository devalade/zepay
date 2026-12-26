import type { ConnectorError, NextAction, PaymentIntent } from "@zepay/domain"

const assertNever = (value: never): never => value

export type Progress = "unpaid" | "waiting" | "paid" | "closed"

export const progressOf = (payment: PaymentIntent): Progress => {
  switch (payment.state) {
    case "requires_payment_method":
    case "requires_confirmation":
      return "unpaid"
    case "requires_action":
    case "processing":
    case "recovering":
      return "waiting"
    case "requires_capture":
    case "succeeded":
    case "partially_captured":
      return "paid"
    case "failed":
    case "canceled":
      return "closed"
    default:
      return assertNever(payment.state)
  }
}

const mayHaveCharged = (error: ConnectorError): boolean => {
  switch (error._tag) {
    case "ConnectorTimeout":
    case "ConnectorUnavailable":
    case "ConnectorUnexpectedResponse":
      return true
    case "ConnectorDeclined":
    case "ConnectorRateLimited":
    case "ConnectorAuthFailed":
    case "ConnectorInvalidRequest":
      return false
    default:
      return assertNever(error)
  }
}

/** Ended with no doubt about the money, so a new payment cannot charge twice. */
export const endedUncharged = (payment: PaymentIntent): boolean =>
  progressOf(payment) === "closed" && payment.attempts.every((attempt) => attempt.error === undefined || !mayHaveCharged(attempt.error))

export const actionOf = (payment: PaymentIntent): NextAction | undefined =>
  payment.attempts.findLast((attempt) => attempt.nextAction !== undefined)?.nextAction

export const errorOf = (payment: PaymentIntent): ConnectorError | undefined =>
  payment.attempts.findLast((attempt) => attempt.error !== undefined)?.error

/** Reads every 3 seconds for 2 minutes: a phone prompt lasts about that long. */
export const checkEvery = 3000
export const checksInARow = 40

/** Only web addresses are followed, never a script. */
export const isWebAddress = (value: string): boolean => /^https?:\/\//iu.test(value)

const productPattern = /^prod_[0-9A-Z]{26}$/u

/** The page this payment came from, where the shopper can pay again. */
export const pageOf = (payment: PaymentIntent): string | undefined => {
  const product = payment.metadata["product_id"] ?? ""
  if (!productPattern.test(product)) {
    return undefined
  }
  const query = new URLSearchParams({ currency: payment.amount.currency })
  const checkout = payment.metadata["checkout_id"] ?? ""
  if (checkout !== "") {
    query.set("checkout", checkout)
  }
  return `/p/${product}?${query.toString()}`
}
