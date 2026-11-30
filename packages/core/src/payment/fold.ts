import { add } from "@zepay/domain"
import type { PaymentAttempt, PaymentEvent, PaymentIntent, PaymentState } from "@zepay/domain"
import { Option } from "effect"
import { fromCreatedEvent, patchLastAttempt, upsertAttempt, upsertRefund } from "./state.ts"
import type { Payment } from "./state.ts"

type NonCreationEvent = Exclude<PaymentEvent, { readonly _tag: "payment_created" }>

const removeNextAction = (attempt: PaymentAttempt, at: PaymentEvent["occurredAt"]): PaymentAttempt => {
  const { nextAction: _nextAction, ...rest } = attempt
  return { ...rest, updatedAt: at }
}

const withIntent = (payment: Payment, intent: PaymentIntent): Payment => ({ ...payment, intent })

const withState = (payment: Payment, state: PaymentState, updatedAt: PaymentEvent["occurredAt"]): Payment =>
  withIntent(payment, { ...payment.intent, state, updatedAt })

const applyEvent = (payment: Payment, event: NonCreationEvent): Payment => {
  const base: Payment = { ...payment, lastSequence: event.sequence }
  switch (event._tag) {
    case "payment_method_attached":
      // The command is only legal while the payment waits for a method, and
      // the event carries no state of its own: replaying it has to move the
      // payment on, or a payment read back from its log waits forever.
      return withIntent(base, {
        ...payment.intent,
        state: "requires_confirmation",
        paymentMethod: event.paymentMethod,
        updatedAt: event.occurredAt
      })
    case "payment_confirmed":
      return withState(base, "processing", event.occurredAt)
    case "fraud_checked":
      return withIntent(base, {
        ...payment.intent,
        fraud: event.check,
        updatedAt: event.occurredAt
      })
    case "action_required":
      return withIntent(base, {
        ...payment.intent,
        state: "requires_action",
        attempts: patchLastAttempt(payment.intent.attempts, (attempt) => ({
          ...attempt,
          nextAction: event.nextAction,
          updatedAt: event.occurredAt
        })),
        updatedAt: event.occurredAt
      })
    case "action_completed":
      return withIntent(base, {
        ...payment.intent,
        state: "processing",
        attempts: patchLastAttempt(payment.intent.attempts, (attempt) =>
          removeNextAction(attempt, event.occurredAt)
        ),
        updatedAt: event.occurredAt
      })
    case "attempt_recorded":
      return withIntent(base, {
        ...payment.intent,
        attempts: upsertAttempt(payment.intent.attempts, event.attempt),
        updatedAt: event.occurredAt
      })
    case "payment_authorized": {
      const authorized = Option.getOrElse(add(payment.authorized, event.amount), () => payment.authorized)
      return {
        ...withState(base, "requires_capture", event.occurredAt),
        authorized
      }
    }
    case "payment_captured": {
      const captured = Option.getOrElse(add(payment.captured, event.amount), () => payment.captured)
      const state: PaymentState =
        captured.amount >= payment.authorized.amount ? "succeeded" : "partially_captured"
      return {
        ...withState(base, state, event.occurredAt),
        captured
      }
    }
    case "payment_failed": {
      const recovery =
        payment.intent.recovery === undefined
          ? undefined
          : { ...payment.intent.recovery, stopReason: "failed" as const }
      const failed = withState(base, "failed", event.occurredAt)
      return recovery === undefined
        ? failed
        : withIntent(failed, { ...failed.intent, recovery })
    }
    case "payment_canceled": {
      const recovery =
        payment.intent.recovery === undefined
          ? undefined
          : { ...payment.intent.recovery, stopReason: "canceled" as const }
      const canceled = withState(base, "canceled", event.occurredAt)
      return recovery === undefined
        ? canceled
        : withIntent(canceled, { ...canceled.intent, recovery })
    }
    case "recovery_scheduled":
      return withIntent(base, {
        ...payment.intent,
        state: "recovering",
        recovery: event.recovery,
        updatedAt: event.occurredAt
      })
    case "recovery_resumed": {
      const recovery = payment.intent.recovery
      if (recovery === undefined) {
        return withState(base, "processing", event.occurredAt)
      }
      const { nextTryAt: _nextTryAt, ...waiting } = recovery
      return withIntent(base, {
        ...payment.intent,
        state: "processing",
        recovery: waiting,
        updatedAt: event.occurredAt
      })
    }
    case "payment_recovered": {
      const captured = Option.getOrElse(add(payment.captured, event.amount), () => payment.captured)
      const recovered = {
        ...withState(base, "succeeded", event.occurredAt),
        captured
      }
      const recovery = payment.intent.recovery
      if (recovery === undefined) {
        return recovered
      }
      const { nextTryAt: _nextTryAt, ...settled } = recovery
      return withIntent(recovered, {
        ...recovered.intent,
        recovery: { ...settled, stopReason: "recovered" }
      })
    }
    case "refund_recorded":
      return withIntent(
        { ...base, refunds: upsertRefund(payment.refunds, event.refund) },
        { ...payment.intent, updatedAt: event.occurredAt }
      )
    default: {
      const unreachable: never = event
      return unreachable
    }
  }
}

const apply = (state: Option.Option<Payment>, event: PaymentEvent): Option.Option<Payment> => {
  if (event._tag === "payment_created") {
    return Option.isSome(state) ? state : Option.some(fromCreatedEvent(event))
  }
  return Option.isNone(state) ? state : Option.some(applyEvent(state.value, event))
}

export const foldFrom = (
  initial: Option.Option<Payment>,
  events: ReadonlyArray<PaymentEvent>
): Option.Option<Payment> => {
  const ordered = events.toSorted((left, right) => left.sequence - right.sequence)
  const pending = Option.isNone(initial)
    ? ordered
    : ordered.filter((event) => event.sequence > initial.value.lastSequence)
  return pending.reduce<Option.Option<Payment>>(apply, initial)
}

export const fold = (events: ReadonlyArray<PaymentEvent>): Option.Option<Payment> =>
  foldFrom(Option.none(), events)
