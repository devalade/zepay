import type { Payout, PayoutAttempt, PayoutCreatedEvent } from "@zepay/domain"

/**
 * The projection of one payout's event log. The domain `Payout` is what the API
 * shows; `lastSequence` is what makes replaying a slice of the log idempotent.
 */
export interface PayoutRecord {
  readonly payout: Payout
  readonly lastSequence: number
}

export const fromCreatedEvent = (event: PayoutCreatedEvent): PayoutRecord => {
  const base: Payout = {
    id: event.payoutId,
    merchantId: event.merchantId,
    amount: event.amount,
    recipient: event.recipient,
    state: "pending",
    attempts: [],
    createdAt: event.occurredAt,
    updatedAt: event.occurredAt
  }
  const payout: Payout = event.reason === undefined ? base : { ...base, reason: event.reason }
  return { payout, lastSequence: event.sequence }
}

export const upsertAttempt = (
  attempts: ReadonlyArray<PayoutAttempt>,
  attempt: PayoutAttempt
): ReadonlyArray<PayoutAttempt> =>
  attempts.some((current) => current.id === attempt.id)
    ? attempts.map((current) => (current.id === attempt.id ? attempt : current))
    : [...attempts, attempt]
