import { Option } from "effect"
import type { ConnectorError, MobileMoneyProvider, NextAction, PaymentIntent, PaymentMethod } from "@zepay/domain"
import { shortId } from "./Money.ts"

export const phases = ["loading", "load_failed", "collect", "submitting", "awaiting", "paid", "closed", "declined"] as const

export type Phase = (typeof phases)[number]

export const phaseOf = (intent: PaymentIntent): Phase => {
  switch (intent.state) {
    case "requires_payment_method":
    case "requires_confirmation":
      return "collect"
    case "requires_action":
    case "processing":
    case "recovering":
      return "awaiting"
    case "requires_capture":
    case "succeeded":
    case "partially_captured":
      return "paid"
    case "failed":
    case "canceled":
      return "closed"
    default:
      return assertNever(intent.state)
  }
}

const assertNever = (value: never): never => value

export const lastOf = <A>(items: ReadonlyArray<A>, accept: (item: A) => boolean): Option.Option<A> => {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]
    if (item !== undefined && accept(item)) {
      return Option.some(item)
    }
  }
  return Option.none()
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
export const endedUncharged = (intent: PaymentIntent): boolean =>
  phaseOf(intent) === "closed" &&
  intent.attempts.every((attempt) => attempt.error === undefined || !mayHaveCharged(attempt.error))

export const actionOf = (intent: PaymentIntent): Option.Option<NextAction> =>
  Option.flatMap(
    lastOf(intent.attempts, (attempt) => attempt.nextAction !== undefined),
    (attempt) => Option.fromUndefinedOr(attempt.nextAction)
  )

export const errorOf = (intent: PaymentIntent): Option.Option<ConnectorError> =>
  Option.flatMap(
    lastOf(intent.attempts, (attempt) => attempt.error !== undefined),
    (attempt) => Option.fromUndefinedOr(attempt.error)
  )

export const providerName = (provider: MobileMoneyProvider): string => {
  switch (provider) {
    case "mtn":
      return "MTN Mobile Money"
    case "orange":
      return "Orange Money"
    case "mpesa":
      return "M-Pesa"
    case "moov":
      return "Moov Money"
    case "wave":
      return "Wave"
    case "celtiis":
      return "Celtiis Cash"
    case "togocom":
      return "Togocom"
    case "free":
      return "Free Money"
    case "airtel":
      return "Airtel Money"
    default:
      return assertNever(provider)
  }
}

/** The network as a shopper says it, short enough for a segmented control. */
export const providerShortName = (provider: MobileMoneyProvider): string => {
  switch (provider) {
    case "mtn":
      return "MTN"
    case "orange":
      return "Orange"
    case "mpesa":
      return "M-Pesa"
    case "moov":
      return "Moov"
    case "wave":
      return "Wave"
    case "celtiis":
      return "Celtiis"
    case "togocom":
      return "Togocom"
    case "free":
      return "Free"
    case "airtel":
      return "Airtel"
    default:
      return assertNever(provider)
  }
}

export const methodName = (method: PaymentMethod): string => {
  switch (method._tag) {
    case "card":
      return `Card · ${shortId(method.token)}`
    case "mobile_money":
      return `${providerName(method.provider)} · ${method.phoneNumber}`
    case "bank_transfer":
      return "Bank transfer"
    case "wallet_redirect":
      return `Wallet · ${method.provider}`
    default:
      return assertNever(method)
  }
}

export const pollLimit = 15

export const pollInterval = "2 seconds"

export const secondsLeft = (attempts: number): number => Math.max(0, (pollLimit - attempts) * 2)
