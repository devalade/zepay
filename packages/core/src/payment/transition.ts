import {
  AmountExceedsCapturable,
  IdempotencyConflict,
  InvalidTransition,
  PaymentNotFound,
  ValidationFailed,
  add,
  zero
} from "@zepay/domain"
import type {
  Money,
  PaymentCreatedEvent,
  PaymentEvent,
  PaymentIntent,
  PaymentState,
  PaymentError,
  Refund
} from "@zepay/domain"
import { Effect, Option } from "effect"
import type {
  PaymentCommand,
  PaymentCommandEnvelope,
  SettleRefundCommand
} from "./commands.ts"
import { capturable, fromCreatedEvent, patchLastAttempt, refundable, upsertAttempt, upsertRefund } from "./state.ts"
import type { Payment } from "./state.ts"

const ensureExisting = (
  current: Option.Option<Payment>,
  intentId: PaymentCommand["intentId"]
): Effect.Effect<Payment, PaymentNotFound> =>
  Option.match(current, {
    onNone: () => Effect.fail(new PaymentNotFound({ paymentId: intentId })),
    onSome: Effect.succeed
  })

const ensureState = (
  payment: Payment,
  allowed: ReadonlyArray<PaymentState>,
  to: PaymentState
): Effect.Effect<Payment, InvalidTransition> =>
  allowed.includes(payment.intent.state)
    ? Effect.succeed(payment)
    : Effect.fail(new InvalidTransition({ from: payment.intent.state, to }))

const positiveIssue = (amount: Money): ValidationFailed | undefined =>
  amount.amount <= 0n
    ? new ValidationFailed({
        issues: [{ path: ["amount"], message: "amount must be positive" }]
      })
    : undefined

const amountIssue = (amount: Money, reference: Money): ValidationFailed | undefined => {
  const positive = positiveIssue(amount)
  if (positive !== undefined) {
    return positive
  }
  if (amount.currency !== reference.currency) {
    return new ValidationFailed({
      issues: [{ path: ["amount", "currency"], message: "amount currency must match the payment currency" }]
    })
  }
  return undefined
}

const ensureAmount = (amount: Money, reference: Money): Effect.Effect<void, ValidationFailed> => {
  const issue = amountIssue(amount, reference)
  return issue === undefined ? Effect.void : Effect.fail(issue)
}

const ensureWithin = (
  requested: Money,
  available: Money
): Effect.Effect<void, AmountExceedsCapturable> =>
  requested.amount > available.amount
    ? Effect.fail(new AmountExceedsCapturable({ requested, capturable: available }))
    : Effect.void

const envelope = (command: PaymentCommandEnvelope, sequence: number) => ({
  eventId: command.eventId,
  intentId: command.intentId,
  sequence,
  occurredAt: command.occurredAt
})

const sequenceAfter = (payment: Payment): number => payment.lastSequence + 1

const intentState = (payment: Payment, state: PaymentState, at: PaymentCommandEnvelope): PaymentIntent => ({
  ...payment.intent,
  state,
  updatedAt: at.occurredAt
})

const ensureSettleable = (payment: Payment): Effect.Effect<void, InvalidTransition> => {
  const captured = payment.intent.state === "succeeded" || payment.intent.state === "partially_captured"
  return captured && payment.captured.amount > 0n
    ? Effect.void
    : Effect.fail(new InvalidTransition({ from: payment.intent.state, to: "succeeded" }))
}

const settleRefund = (
  payment: Payment,
  command: SettleRefundCommand
): Effect.Effect<Refund, ValidationFailed | InvalidTransition> => {
  const existing = payment.refunds.find((refund) => refund.id === command.refundId)
  if (existing === undefined) {
    return Effect.fail(
      new ValidationFailed({
        issues: [{ path: ["refundId"], message: "refund not found on the payment" }]
      })
    )
  }
  if (existing.state !== "pending") {
    return Effect.fail(new InvalidTransition({ from: existing.state, to: command.state }))
  }
  return Effect.succeed({
    ...existing,
    state: command.state,
    ...(command.fee === undefined ? undefined : { fee: command.fee }),
    updatedAt: command.occurredAt
  })
}

export const transition = Effect.fn("Payment.transition")(
  function* (
    current: Option.Option<Payment>,
    command: PaymentCommand
  ): Effect.fn.Return<readonly [Payment, ReadonlyArray<PaymentEvent>], PaymentError> {
    switch (command._tag) {
      case "create_payment": {
        if (Option.isSome(current)) {
          return yield* new InvalidTransition({
            from: current.value.intent.state,
            to: command.paymentMethod === undefined ? "requires_payment_method" : "requires_confirmation"
          })
        }
        const issue = positiveIssue(command.amount)
        if (issue !== undefined) {
          return yield* issue
        }
        const createdBase: PaymentCreatedEvent = {
          _tag: "payment_created",
          ...envelope(command, 1),
          merchantId: command.merchantId,
          amount: command.amount,
          captureMode: command.captureMode,
          metadata: command.metadata
        }
        const withMethod: PaymentCreatedEvent =
          command.paymentMethod === undefined
            ? createdBase
            : { ...createdBase, paymentMethod: command.paymentMethod }
        const withOffSession: PaymentCreatedEvent =
          command.offSession === undefined ? withMethod : { ...withMethod, offSession: command.offSession }
        const created: PaymentCreatedEvent =
          command.description === undefined
            ? withOffSession
            : { ...withOffSession, description: command.description }
        return [fromCreatedEvent(created), [created]]
      }
      case "attach_payment_method": {
        const payment = yield* ensureExisting(current, command.intentId)
        const allowed = yield* ensureState(payment, ["requires_payment_method"], "requires_confirmation")
        const intent: PaymentIntent = {
          ...allowed.intent,
          state: "requires_confirmation",
          paymentMethod: command.paymentMethod,
          updatedAt: command.occurredAt
        }
        const sequence = sequenceAfter(allowed)
        return [
          { ...allowed, intent, lastSequence: sequence },
          [
            {
              _tag: "payment_method_attached",
              ...envelope(command, sequence),
              paymentMethod: command.paymentMethod
            }
          ]
        ]
      }
      case "confirm_payment": {
        const payment = yield* ensureExisting(current, command.intentId)
        const allowed = yield* ensureState(payment, ["requires_confirmation"], "processing")
        const sequence = sequenceAfter(allowed)
        return [
          { ...allowed, intent: intentState(allowed, "processing", command), lastSequence: sequence },
          [{ _tag: "payment_confirmed", ...envelope(command, sequence) }]
        ]
      }
      case "record_fraud_check": {
        const payment = yield* ensureExisting(current, command.intentId)
        const allowed = yield* ensureState(payment, ["processing"], "processing")
        const sequence = sequenceAfter(allowed)
        return [
          {
            ...allowed,
            intent: { ...allowed.intent, fraud: command.check, updatedAt: command.occurredAt },
            lastSequence: sequence
          },
          [{ _tag: "fraud_checked", ...envelope(command, sequence), check: command.check }]
        ]
      }
      case "record_attempt": {
        const payment = yield* ensureExisting(current, command.intentId)
        const allowed = yield* ensureState(payment, ["processing", "requires_action"], "processing")
        if (command.attempt.intentId !== allowed.intent.id) {
          return yield* new ValidationFailed({
            issues: [{ path: ["attempt", "intentId"], message: "attempt belongs to another payment" }]
          })
        }
        const attempts = upsertAttempt(allowed.intent.attempts, command.attempt)
        const sequence = sequenceAfter(allowed)
        return [
          {
            ...allowed,
            intent: { ...allowed.intent, attempts, updatedAt: command.occurredAt },
            lastSequence: sequence
          },
          [{ _tag: "attempt_recorded", ...envelope(command, sequence), attempt: command.attempt }]
        ]
      }
      case "authorize_payment": {
        const payment = yield* ensureExisting(current, command.intentId)
        const allowed = yield* ensureState(payment, ["processing", "requires_action"], "requires_capture")
        yield* ensureAmount(command.amount, allowed.intent.amount)
        yield* ensureWithin(command.amount, allowed.intent.amount)
        const authorized = Option.getOrElse(add(allowed.authorized, command.amount), () => allowed.authorized)
        const sequence = sequenceAfter(allowed)
        return [
          {
            ...allowed,
            authorized,
            intent: intentState(allowed, "requires_capture", command),
            lastSequence: sequence
          },
          [{ _tag: "payment_authorized", ...envelope(command, sequence), amount: command.amount }]
        ]
      }
      case "require_action": {
        const payment = yield* ensureExisting(current, command.intentId)
        const allowed = yield* ensureState(payment, ["processing"], "requires_action")
        const attempts = patchLastAttempt(allowed.intent.attempts, (attempt) => ({
          ...attempt,
          nextAction: command.nextAction,
          updatedAt: command.occurredAt
        }))
        const sequence = sequenceAfter(allowed)
        return [
          {
            ...allowed,
            intent: { ...intentState(allowed, "requires_action", command), attempts },
            lastSequence: sequence
          },
          [{ _tag: "action_required", ...envelope(command, sequence), nextAction: command.nextAction }]
        ]
      }
      case "complete_action": {
        const payment = yield* ensureExisting(current, command.intentId)
        const allowed = yield* ensureState(payment, ["requires_action"], "processing")
        const attempts = patchLastAttempt(allowed.intent.attempts, (attempt) => {
          const { nextAction: _nextAction, ...rest } = attempt
          return { ...rest, updatedAt: command.occurredAt }
        })
        const sequence = sequenceAfter(allowed)
        return [
          {
            ...allowed,
            intent: { ...intentState(allowed, "processing", command), attempts },
            lastSequence: sequence
          },
          [{ _tag: "action_completed", ...envelope(command, sequence) }]
        ]
      }
      case "capture_payment": {
        const payment = yield* ensureExisting(current, command.intentId)
        const allowed = yield* ensureState(
          payment,
          ["requires_capture", "partially_captured"],
          "succeeded"
        )
        yield* ensureAmount(command.amount, allowed.intent.amount)
        const available = Option.getOrElse(capturable(allowed), () => zero(allowed.intent.amount.currency))
        yield* ensureWithin(command.amount, available)
        const captured = Option.getOrElse(add(allowed.captured, command.amount), () => allowed.captured)
        const state: PaymentState =
          captured.amount >= allowed.authorized.amount ? "succeeded" : "partially_captured"
        const sequence = sequenceAfter(allowed)
        return [
          {
            ...allowed,
            captured,
            intent: intentState(allowed, state, command),
            lastSequence: sequence
          },
          [{ _tag: "payment_captured", ...envelope(command, sequence), amount: command.amount }]
        ]
      }
      case "request_refund": {
        const payment = yield* ensureExisting(current, command.intentId)
        const allowed = yield* ensureState(
          payment,
          ["succeeded", "partially_captured", "canceled"],
          "succeeded"
        )
        yield* ensureAmount(command.amount, allowed.intent.amount)
        const available = Option.getOrElse(refundable(allowed), () => zero(allowed.intent.amount.currency))
        yield* ensureWithin(command.amount, available)
        if (allowed.refunds.some((refund) => refund.id === command.refundId)) {
          return yield* new IdempotencyConflict({ key: command.refundId })
        }
        const refundBase: Refund = {
          id: command.refundId,
          intentId: allowed.intent.id,
          amount: command.amount,
          state: "pending",
          createdAt: command.occurredAt,
          updatedAt: command.occurredAt
        }
        const refund: Refund =
          command.reason === undefined ? refundBase : { ...refundBase, reason: command.reason }
        const sequence = sequenceAfter(allowed)
        return [
          {
            ...allowed,
            refunds: [...allowed.refunds, refund],
            intent: { ...allowed.intent, updatedAt: command.occurredAt },
            lastSequence: sequence
          },
          [{ _tag: "refund_recorded", ...envelope(command, sequence), refund }]
        ]
      }
      case "settle_refund": {
        const payment = yield* ensureExisting(current, command.intentId)
        yield* ensureSettleable(payment)
        const refund = yield* settleRefund(payment, command)
        const refunds = upsertRefund(payment.refunds, refund)
        const sequence = sequenceAfter(payment)
        return [
          {
            ...payment,
            refunds,
            intent: { ...payment.intent, updatedAt: command.occurredAt },
            lastSequence: sequence
          },
          [{ _tag: "refund_recorded", ...envelope(command, sequence), refund }]
        ]
      }
      case "cancel_payment": {
        const payment = yield* ensureExisting(current, command.intentId)
        const allowed = yield* ensureState(
          payment,
          [
            "requires_payment_method",
            "requires_confirmation",
            "processing",
            "requires_action",
            "requires_capture",
            "partially_captured",
            "recovering"
          ],
          "canceled"
        )
        const sequence = sequenceAfter(allowed)
        const canceledBase: PaymentEvent = {
          _tag: "payment_canceled",
          ...envelope(command, sequence)
        }
        const canceled: PaymentEvent =
          command.reason === undefined ? canceledBase : { ...canceledBase, reason: command.reason }
        return [
          {
            ...allowed,
            intent: intentState(allowed, "canceled", command),
            lastSequence: sequence
          },
          [canceled]
        ]
      }
      case "fail_payment": {
        const payment = yield* ensureExisting(current, command.intentId)
        const allowed = yield* ensureState(
          payment,
          ["requires_payment_method", "requires_confirmation", "processing", "requires_action", "recovering"],
          "failed"
        )
        const sequence = sequenceAfter(allowed)
        return [
          { ...allowed, intent: intentState(allowed, "failed", command), lastSequence: sequence },
          [{ _tag: "payment_failed", ...envelope(command, sequence), error: command.error }]
        ]
      }
      case "schedule_recovery": {
        const payment = yield* ensureExisting(current, command.intentId)
        const allowed = yield* ensureState(payment, ["processing"], "recovering")
        const sequence = sequenceAfter(allowed)
        return [
          {
            ...allowed,
            intent: {
              ...intentState(allowed, "recovering", command),
              recovery: command.recovery
            },
            lastSequence: sequence
          },
          [
            {
              _tag: "recovery_scheduled",
              ...envelope(command, sequence),
              recovery: command.recovery
            }
          ]
        ]
      }
      case "resume_recovery": {
        const payment = yield* ensureExisting(current, command.intentId)
        const allowed = yield* ensureState(payment, ["recovering"], "processing")
        const recovery = allowed.intent.recovery
        if (recovery === undefined) {
          return yield* new InvalidTransition({ from: "recovering", to: "processing" })
        }
        const { nextTryAt: _nextTryAt, ...waiting } = recovery
        const sequence = sequenceAfter(allowed)
        return [
          {
            ...allowed,
            intent: {
              ...intentState(allowed, "processing", command),
              recovery: waiting
            },
            lastSequence: sequence
          },
          [{ _tag: "recovery_resumed", ...envelope(command, sequence) }]
        ]
      }
      case "recover_payment": {
        const payment = yield* ensureExisting(current, command.intentId)
        const allowed = yield* ensureState(
          payment,
          ["processing", "requires_capture", "partially_captured"],
          "succeeded"
        )
        yield* ensureAmount(command.amount, allowed.intent.amount)
        const recovery = allowed.intent.recovery
        const captured = Option.getOrElse(add(allowed.captured, command.amount), () => allowed.captured)
        const intent: PaymentIntent = intentState(allowed, "succeeded", command)
        const withRecovery: PaymentIntent =
          recovery === undefined
            ? intent
            : (() => {
                const { nextTryAt: _nextTryAt, ...settled } = recovery
                return { ...intent, recovery: { ...settled, stopReason: "recovered" } }
              })()
        const sequence = sequenceAfter(allowed)
        return [
          { ...allowed, captured, intent: withRecovery, lastSequence: sequence },
          [{ _tag: "payment_recovered", ...envelope(command, sequence), amount: command.amount }]
        ]
      }
      default: {
        const unreachable: never = command
        return unreachable
      }
    }
  }
)
