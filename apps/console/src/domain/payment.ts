import type { PaymentView } from "@zepay/api-spec"
import { formatMoney, makeMoney } from "@zepay/domain"
import type { ConnectorError, DeclineCode, Money, PaymentEvent, PaymentIntent, PaymentMethod } from "@zepay/domain"
import { DateTime } from "effect"
import { methodName } from "./words.ts"
import { whenOf } from "./when.ts"

export type Tone = "good" | "bad" | "wait" | "you" | "quiet"

export interface PaymentStatus {
  readonly label: string
  readonly tone: Tone
  /** Why, when the label alone leaves a question. */
  readonly why?: string
}

export const declineReason: Record<DeclineCode, string> = {
  insufficient_funds: "Not enough money on the account",
  do_not_honor: "Their bank refused without saying why",
  expired_card: "The card has expired",
  incorrect_cvc: "The security code was wrong",
  fraud_suspected: "Their bank suspected fraud",
  authentication_required: "They did not confirm with their bank",
  card_not_supported: "Their bank does not allow this kind of payment",
  currency_not_supported: "Their card cannot pay in this currency",
  limit_exceeded: "Over their spending limit",
  lost_or_stolen: "The card was reported lost or stolen",
  processing_error: "Their bank could not process it",
  generic_decline: "Their bank refused it"
}

const isRefund = (payment: PaymentView): payment is PaymentView & { readonly refunded: Money } =>
  payment.refunded !== undefined && payment.refunded.amount > 0n

const paidStatus = (payment: PaymentView): PaymentStatus => {
  if (payment.dispute !== undefined) {
    return payment.dispute === "open"
      ? { label: "Disputed", tone: "you", why: "The shopper asked their bank for the money back. Answer it in your provider's dashboard." }
      : { label: "Dispute lost", tone: "bad", why: "The bank gave the money back to the shopper." }
  }
  if (payment.markedFraud === true) {
    return { label: "Fraud", tone: "bad", why: "You marked this payment as fraud." }
  }
  if (!isRefund(payment)) {
    return { label: "Paid", tone: "good" }
  }
  return payment.refunded.amount >= payment.amount.amount
    ? { label: "Refunded", tone: "quiet" }
    : { label: "Part refunded", tone: "quiet" }
}

const failedStatus = (payment: PaymentIntent): PaymentStatus => {
  if (payment.fraud?.decision === "block") {
    return { label: "Blocked", tone: "bad", why: payment.fraud.reasons[0] ?? "Your fraud rules stopped it" }
  }
  const error = payment.attempts.at(-1)?.error
  return error?._tag === "ConnectorDeclined"
    ? { label: "Declined", tone: "bad", why: declineReason[error.declineCode] }
    : { label: "Failed", tone: "bad", why: "No provider could take it" }
}

/** What a payment is, in the words of the person who is owed the money. */
export const statusOf = (payment: PaymentView): PaymentStatus => {
  switch (payment.state) {
    case "succeeded":
      return paidStatus(payment)
    case "requires_capture":
      return payment.fraud?.decision === "review"
        ? { label: "Needs you", tone: "you", why: payment.fraud.reasons[0] ?? "Held by your fraud rules" }
        : { label: "Needs you", tone: "you", why: "Approved, but the money is not taken yet" }
    case "partially_captured":
      return { label: "Needs you", tone: "you", why: "Only part of the money is taken" }
    case "requires_payment_method":
      return { label: "Waiting for shopper", tone: "wait", why: "They have not picked how to pay" }
    case "requires_confirmation":
      return { label: "Waiting for shopper", tone: "wait", why: "They have not pressed Pay" }
    case "requires_action":
      return { label: "Waiting for shopper", tone: "wait", why: "They still have to approve it" }
    case "processing":
      return { label: "In progress", tone: "wait", why: "The provider has not answered yet" }
    case "recovering":
      return { label: "Trying again", tone: "wait", why: "Zepay tries again on its own" }
    case "failed":
      return failedStatus(payment)
    case "canceled":
      return { label: "Canceled", tone: "quiet" }
  }
}

/** Did money reach the merchant? */
export const isMoneyIn = (payment: PaymentIntent): boolean =>
  payment.state === "succeeded" || payment.state === "partially_captured"

const filled = (value: string | undefined): string | undefined =>
  value === undefined || value.trim() === "" ? undefined : value.trim()

export interface Shopper {
  readonly name: string | undefined
  readonly email: string | undefined
  readonly phone: string | undefined
}

export const shopperOf = (payment: PaymentIntent): Shopper => ({
  name: filled(payment.metadata["name"]),
  email: filled(payment.metadata["email"]) ?? filled(payment.metadata["subscriber_email"]),
  phone: payment.paymentMethod?._tag === "mobile_money" ? payment.paymentMethod.phoneNumber : undefined
})

/** The person when Zepay knows them, else what they paid for. */
export const titleOf = (payment: PaymentIntent): string => {
  const { name, email } = shopperOf(payment)
  return name ?? email ?? payment.description ?? "Payment"
}

export const subtitleOf = (payment: PaymentIntent): string | undefined => {
  const { name, email } = shopperOf(payment)
  return name === undefined && email === undefined ? undefined : payment.description
}

const maskPhone = (phone: string): string => {
  const digits = phone.replaceAll(/\s/gu, "")
  return digits.length < 9 ? digits : `${digits.slice(0, digits.length - 6)} •• •• ${digits.slice(-2)}`
}

export const methodLabelOf = (method: PaymentMethod | undefined): string => {
  switch (method?._tag) {
    case "mobile_money":
      return methodName(method.provider)
    case "wallet_redirect":
      return methodName(method.provider)
    case "bank_transfer":
      return "Bank transfer"
    case "card":
      return "Card"
    case undefined:
      return "Not chosen yet"
  }
}

export const methodDetailOf = (method: PaymentMethod | undefined): string | undefined =>
  method?._tag === "mobile_money" ? maskPhone(method.phoneNumber) : undefined

const ownKeys: ReadonlySet<string> = new Set([
  "amount_currency",
  "amount_source",
  "email",
  "exchange_rate",
  "name",
  "price_id",
  "price_interval",
  "price_type",
  "product_id",
  "rate_as_of",
  "renewal_period",
  "subscriber_email",
  "subscription_consent",
  "subscription_id",
  "subscription_intent",
  "subscription_renewal"
])

/** What the merchant's own code attached. Zepay's own notes stay out of it. */
export const ownDetailsOf = (payment: PaymentIntent): ReadonlyArray<readonly [string, string]> =>
  Object.entries(payment.metadata).filter(([key, value]) => !ownKeys.has(key) && value.trim() !== "")

export interface Step {
  readonly id: string
  readonly title: string
  readonly note?: string
  readonly at: PaymentEvent["occurredAt"]
  readonly tone: Tone
}

const attemptTitle = (provider: string, error: ConnectorError | undefined): Pick<Step, "title" | "tone" | "note"> => {
  switch (error?._tag) {
    case undefined:
      return { title: `Sent to ${provider}`, tone: "good" }
    case "ConnectorDeclined":
      return { title: "Declined", note: `${declineReason[error.declineCode]}. They were not charged.`, tone: "bad" }
    case "ConnectorTimeout":
      return { title: `${provider} did not answer in time`, tone: "wait" }
    case "ConnectorUnavailable":
      return { title: `${provider} was down`, tone: "wait" }
    case "ConnectorRateLimited":
      return { title: `${provider} was too busy`, tone: "wait" }
    case "ConnectorAuthFailed":
      return { title: `${provider} refused your keys`, note: "Update them on the Providers page.", tone: "bad" }
    case "ConnectorInvalidRequest":
      return { title: `${provider} rejected the details`, note: error.message, tone: "bad" }
    case "ConnectorUnexpectedResponse":
      return { title: `${provider} gave an answer Zepay could not read`, tone: "wait" }
  }
}

const stepOf = (event: PaymentEvent, providerOf: (accountId: string) => string): Omit<Step, "id" | "at"> | undefined => {
  switch (event._tag) {
    case "payment_created":
      if (filled(event.metadata["subscription_renewal"]) !== undefined) {
        return { title: "Renewal due", tone: "good" }
      }
      return filled(event.metadata["price_id"]) === undefined
        ? { title: "Payment created", tone: "good" }
        : { title: "The shopper pressed Pay", tone: "good" }
    case "fraud_checked":
      switch (event.check.decision) {
        case "allow":
          return undefined
        case "review":
          return { title: "Held for you", note: event.check.reasons.join(" "), tone: "you" }
        case "block":
          return { title: "Stopped by the fraud check", note: event.check.reasons.join(" "), tone: "bad" }
      }
      break
    case "action_required":
      switch (event.nextAction._tag) {
        case "await_mobile_confirmation":
          return { title: "Asked to approve on their phone", tone: "wait" }
        case "display_otp":
          return { title: "Asked for a code", tone: "wait" }
        case "redirect_to_url":
          return { title: "Sent to a page to confirm", tone: "wait" }
      }
      break
    case "action_completed":
      return { title: "The shopper approved", tone: "good" }
    case "attempt_recorded":
      return event.attempt.result === "pending"
        ? undefined
        : attemptTitle(providerOf(event.attempt.connectorAccountId), event.attempt.error)
    case "payment_authorized":
      return { title: "Approved", note: `${formatMoney(event.amount)} is held for you`, tone: "good" }
    case "payment_captured":
      return { title: `${formatMoney(event.amount)} taken`, tone: "good" }
    case "payment_failed":
      return event.error._tag === "AllConnectorsFailed" || event.error._tag === "NoEligibleConnector"
        ? { title: "No provider could take it", note: "The shopper was not charged.", tone: "bad" }
        : undefined
    case "recovery_scheduled":
      return event.recovery.nextTryAt === undefined
        ? undefined
        : { title: "Zepay will try again", note: `Next try ${whenOf(event.recovery.nextTryAt)}`, tone: "wait" }
    case "payment_recovered":
      return { title: "Paid after another try", tone: "good" }
    case "payment_canceled":
      return { title: "Canceled", ...(filled(event.reason) === undefined ? undefined : { note: event.reason }), tone: "quiet" }
    case "refund_recorded": {
      const amount = formatMoney(event.refund.amount)
      const note = filled(event.refund.reason)
      switch (event.refund.state) {
        case "succeeded":
          return { title: `${amount} refunded`, ...(note === undefined ? undefined : { note }), tone: "good" }
        case "pending":
          return { title: `${amount} on its way back`, ...(note === undefined ? undefined : { note }), tone: "wait" }
        case "failed":
          return { title: `The refund of ${amount} failed`, note: "The money is still with you.", tone: "bad" }
      }
      break
    }
    case "payment_method_attached":
    case "payment_confirmed":
    case "recovery_resumed":
      return undefined
  }
}

const minuteMs = 60_000

/** The same news twice reads as noise: an approval taken at once, or a refund that has since arrived. */
const isOldNews = (event: PaymentEvent, later: ReadonlyArray<PaymentEvent>): boolean =>
  later.some(
    (next) =>
      (event._tag === "payment_authorized" &&
        next._tag === "payment_captured" &&
        DateTime.toEpochMillis(next.occurredAt) - DateTime.toEpochMillis(event.occurredAt) < minuteMs) ||
      (event._tag === "refund_recorded" && next._tag === "refund_recorded" && next.refund.id === event.refund.id)
  )

/** Everything that happened to a payment, first to last, as a merchant would tell it. */
export const storyOf = (
  events: ReadonlyArray<PaymentEvent>,
  providerOf: (accountId: string) => string
): ReadonlyArray<Step> => {
  const ordered = events.toSorted((left, right) => left.sequence - right.sequence)
  return ordered.flatMap((event, index) => {
    const step = isOldNews(event, ordered.slice(index + 1)) ? undefined : stepOf(event, providerOf)
    return step === undefined ? [] : [{ ...step, id: event.eventId, at: event.occurredAt }]
  })
}

/** Money sent back or on its way back. A refund that failed is still with the merchant. */
export const givenBackOf = (payment: PaymentView, events: ReadonlyArray<PaymentEvent>): Money => {
  const refunds = new Map<string, bigint>()
  for (const event of events.toSorted((left, right) => left.sequence - right.sequence)) {
    if (event._tag === "refund_recorded") {
      refunds.set(event.refund.id, event.refund.state === "failed" ? 0n : event.refund.amount.amount)
    }
  }
  const sent = [...refunds.values()].reduce((sum, amount) => sum + amount, 0n)
  const settled = payment.refunded?.amount ?? 0n
  return makeMoney(sent > settled ? sent : settled, payment.amount.currency)
}

/** The money taken so far, which a refund cannot go past. */
export const takenOf = (payment: PaymentIntent, events: ReadonlyArray<PaymentEvent>): Money => {
  switch (payment.state) {
    case "succeeded":
      return payment.amount
    case "partially_captured":
      return makeMoney(
        events.reduce((sum, event) => (event._tag === "payment_captured" ? sum + event.amount.amount : sum), 0n),
        payment.amount.currency
      )
    default:
      return makeMoney(0n, payment.amount.currency)
  }
}
