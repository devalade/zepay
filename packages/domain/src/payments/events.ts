import { Schema } from "effect"
import { DomainError } from "../errors/union.ts"
import { FraudCheck } from "../fraud.ts"
import { EventId, MerchantId, PaymentId } from "../ids.ts"
import { Money } from "../money.ts"
import { Timestamp } from "../time.ts"
import { PaymentAttempt } from "./attempt.ts"
import { NextAction } from "./next-action.ts"
import { PaymentMethod } from "./payment-method.ts"
import { Recovery } from "./recovery.ts"
import { Refund } from "./refund.ts"
import { CaptureMode } from "./states.ts"

const envelope = {
  eventId: EventId,
  intentId: PaymentId,
  sequence: Schema.Int,
  occurredAt: Timestamp
}

export const PaymentCreatedEvent = Schema.TaggedStruct("payment_created", {
  ...envelope,
  merchantId: MerchantId,
  amount: Money,
  captureMode: CaptureMode,
  paymentMethod: Schema.optionalKey(PaymentMethod),
  offSession: Schema.optionalKey(Schema.Boolean),
  description: Schema.optionalKey(Schema.String),
  metadata: Schema.Record(Schema.String, Schema.String)
})

export type PaymentCreatedEvent = typeof PaymentCreatedEvent.Type

export const PaymentMethodAttachedEvent = Schema.TaggedStruct("payment_method_attached", {
  ...envelope,
  paymentMethod: PaymentMethod
})

export type PaymentMethodAttachedEvent = typeof PaymentMethodAttachedEvent.Type

export const PaymentConfirmedEvent = Schema.TaggedStruct("payment_confirmed", {
  ...envelope
})

export const FraudCheckedEvent = Schema.TaggedStruct("fraud_checked", {
  ...envelope,
  check: FraudCheck
})

export type FraudCheckedEvent = typeof FraudCheckedEvent.Type

export type PaymentConfirmedEvent = typeof PaymentConfirmedEvent.Type

export const ActionRequiredEvent = Schema.TaggedStruct("action_required", {
  ...envelope,
  nextAction: NextAction
})

export type ActionRequiredEvent = typeof ActionRequiredEvent.Type

export const ActionCompletedEvent = Schema.TaggedStruct("action_completed", {
  ...envelope
})

export type ActionCompletedEvent = typeof ActionCompletedEvent.Type

export const AttemptRecordedEvent = Schema.TaggedStruct("attempt_recorded", {
  ...envelope,
  attempt: PaymentAttempt
})

export type AttemptRecordedEvent = typeof AttemptRecordedEvent.Type

export const PaymentAuthorizedEvent = Schema.TaggedStruct("payment_authorized", {
  ...envelope,
  amount: Money
})

export type PaymentAuthorizedEvent = typeof PaymentAuthorizedEvent.Type

export const PaymentCapturedEvent = Schema.TaggedStruct("payment_captured", {
  ...envelope,
  amount: Money
})

export type PaymentCapturedEvent = typeof PaymentCapturedEvent.Type

export const PaymentFailedEvent = Schema.TaggedStruct("payment_failed", {
  ...envelope,
  error: DomainError
})

export type PaymentFailedEvent = typeof PaymentFailedEvent.Type

export const RecoveryScheduledEvent = Schema.TaggedStruct("recovery_scheduled", {
  ...envelope,
  recovery: Recovery
})

export type RecoveryScheduledEvent = typeof RecoveryScheduledEvent.Type

export const RecoveryResumedEvent = Schema.TaggedStruct("recovery_resumed", {
  ...envelope
})

export type RecoveryResumedEvent = typeof RecoveryResumedEvent.Type

export const PaymentRecoveredEvent = Schema.TaggedStruct("payment_recovered", {
  ...envelope,
  amount: Money
})

export type PaymentRecoveredEvent = typeof PaymentRecoveredEvent.Type

export const PaymentCanceledEvent = Schema.TaggedStruct("payment_canceled", {
  ...envelope,
  reason: Schema.optionalKey(Schema.String)
})

export type PaymentCanceledEvent = typeof PaymentCanceledEvent.Type

export const RefundRecordedEvent = Schema.TaggedStruct("refund_recorded", {
  ...envelope,
  refund: Refund
})

export type RefundRecordedEvent = typeof RefundRecordedEvent.Type

export const PaymentEvent = Schema.Union([
  PaymentCreatedEvent,
  PaymentMethodAttachedEvent,
  PaymentConfirmedEvent,
  FraudCheckedEvent,
  ActionRequiredEvent,
  ActionCompletedEvent,
  AttemptRecordedEvent,
  PaymentAuthorizedEvent,
  PaymentCapturedEvent,
  PaymentFailedEvent,
  RecoveryScheduledEvent,
  RecoveryResumedEvent,
  PaymentRecoveredEvent,
  PaymentCanceledEvent,
  RefundRecordedEvent
])

export type PaymentEvent = typeof PaymentEvent.Type
