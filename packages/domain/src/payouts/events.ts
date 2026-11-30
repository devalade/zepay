import { Schema } from "effect"
import { DomainError } from "../errors/union.ts"
import { ProviderFee } from "../fees.ts"
import { EventId, MerchantId, PayoutId } from "../ids.ts"
import { Money } from "../money.ts"
import { Timestamp } from "../time.ts"
import { PayoutAttempt, Recipient } from "./payout.ts"

const envelope = {
  eventId: EventId,
  payoutId: PayoutId,
  sequence: Schema.Int,
  occurredAt: Timestamp
}

export const PayoutCreatedEvent = Schema.TaggedStruct("payout_created", {
  ...envelope,
  merchantId: MerchantId,
  amount: Money,
  recipient: Recipient,
  reason: Schema.optionalKey(Schema.String)
})

export type PayoutCreatedEvent = typeof PayoutCreatedEvent.Type

export const PayoutAttemptRecordedEvent = Schema.TaggedStruct("payout_attempt_recorded", {
  ...envelope,
  attempt: PayoutAttempt
})

export type PayoutAttemptRecordedEvent = typeof PayoutAttemptRecordedEvent.Type

export const PayoutProcessingEvent = Schema.TaggedStruct("payout_processing", {
  ...envelope
})

export type PayoutProcessingEvent = typeof PayoutProcessingEvent.Type

export const PayoutSucceededEvent = Schema.TaggedStruct("payout_succeeded", {
  ...envelope,
  fee: Schema.optionalKey(ProviderFee)
})

export type PayoutSucceededEvent = typeof PayoutSucceededEvent.Type

export const PayoutFailedEvent = Schema.TaggedStruct("payout_failed", {
  ...envelope,
  failureReason: Schema.String,
  error: Schema.optionalKey(DomainError)
})

export type PayoutFailedEvent = typeof PayoutFailedEvent.Type

export const PayoutEvent = Schema.Union([
  PayoutCreatedEvent,
  PayoutAttemptRecordedEvent,
  PayoutProcessingEvent,
  PayoutSucceededEvent,
  PayoutFailedEvent
])

export type PayoutEvent = typeof PayoutEvent.Type
