import { subtract, sum, zero } from "@zepay/domain"
import type {
  Money,
  PaymentAttempt,
  PaymentCreatedEvent,
  PaymentIntent,
  Refund
} from "@zepay/domain"
import { Option } from "effect"

export interface Payment {
  readonly intent: PaymentIntent
  readonly authorized: Money
  readonly captured: Money
  readonly refunds: ReadonlyArray<Refund>
  readonly lastSequence: number
}

export const fromCreatedEvent = (event: PaymentCreatedEvent): Payment => {
  const intentBase: PaymentIntent = {
    id: event.intentId,
    merchantId: event.merchantId,
    amount: event.amount,
    captureMode: event.captureMode,
    state: event.paymentMethod === undefined ? "requires_payment_method" : "requires_confirmation",
    attempts: [],
    metadata: event.metadata,
    createdAt: event.occurredAt,
    updatedAt: event.occurredAt
  }
  const withMethod: PaymentIntent =
    event.paymentMethod === undefined
      ? intentBase
      : { ...intentBase, paymentMethod: event.paymentMethod }
  const withOffSession: PaymentIntent =
    event.offSession === undefined ? withMethod : { ...withMethod, offSession: event.offSession }
  const intent: PaymentIntent =
    event.description === undefined ? withOffSession : { ...withOffSession, description: event.description }
  const currency = event.amount.currency
  return {
    intent,
    authorized: zero(currency),
    captured: zero(currency),
    refunds: [],
    lastSequence: event.sequence
  }
}

export const capturable = (payment: Payment): Option.Option<Money> =>
  subtract(payment.authorized, payment.captured)

export const committedRefunds = (payment: Payment): Option.Option<Money> => {
  const amounts = payment.refunds
    .filter((refund) => refund.state !== "failed")
    .map((refund) => refund.amount)
  return amounts.length === 0 ? Option.some(zero(payment.intent.amount.currency)) : sum(amounts)
}

export const refundable = (payment: Payment): Option.Option<Money> =>
  Option.flatMap(committedRefunds(payment), (committed) => subtract(payment.captured, committed))

export const upsertAttempt = (
  attempts: ReadonlyArray<PaymentAttempt>,
  attempt: PaymentAttempt
): ReadonlyArray<PaymentAttempt> =>
  attempts.some((current) => current.id === attempt.id)
    ? attempts.map((current) => (current.id === attempt.id ? attempt : current))
    : [...attempts, attempt]

export const patchLastAttempt = (
  attempts: ReadonlyArray<PaymentAttempt>,
  patch: (attempt: PaymentAttempt) => PaymentAttempt
): ReadonlyArray<PaymentAttempt> => {
  const last = attempts.length - 1
  return last < 0 ? attempts : attempts.map((attempt, index) => (index === last ? patch(attempt) : attempt))
}

export const upsertRefund = (refunds: ReadonlyArray<Refund>, refund: Refund): ReadonlyArray<Refund> =>
  refunds.some((current) => current.id === refund.id)
    ? refunds.map((current) => (current.id === refund.id ? refund : current))
    : [...refunds, refund]
