import type { PaymentError, PaymentState } from "@zepay/domain"
import { paymentStates, zero } from "@zepay/domain"
import { it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { expect } from "vitest"
import { PaymentCommand } from "../../src/payment/commands.ts"
import type { PaymentCommand as PaymentCommandType, PaymentCommandTag } from "../../src/payment/commands.ts"
import type { Payment } from "../../src/payment/state.ts"
import { transition } from "../../src/payment/transition.ts"
import { fold } from "../../src/payment/fold.ts"
import type { post } from "../../src/ledger/ledger.ts"
import type { LedgerEntry } from "../../src/ledger/ledger.ts"
import { card, decline, eventIdAt, harness, intentId, paymentIdAt, refundIdAt, runCommands, timestampAt, usd } from "../support.ts"
import type { Harness } from "../support.ts"

const pendingRefundId = refundIdAt(900)

const build = (
  state: PaymentState,
  h: Harness,
  withPendingRefund: boolean
): Effect.Effect<Payment, PaymentError> => {
  const created = h.createWithMethod(card)
  const confirmed = h.confirm()
  const authorized = h.authorize(10_000n)
  const flow: ReadonlyArray<PaymentCommandType> = (() => {
    switch (state) {
      case "requires_payment_method":
        return [h.createWithoutMethod()]
      case "requires_confirmation":
        return [created]
      case "processing":
        return [created, confirmed]
      case "requires_action":
        return [created, confirmed, h.requireAction()]
      case "requires_capture":
        return [created, confirmed, authorized]
      case "partially_captured":
        return [created, confirmed, authorized, h.capture(4000n)]
      case "recovering":
        return [created, confirmed, h.scheduleRecovery()]
      case "succeeded":
        return [created, confirmed, authorized, h.capture(10_000n)]
      case "failed":
        return [created, h.fail(decline)]
      case "canceled":
        return [created, confirmed, authorized, h.capture(1000n), h.cancel()]
      default: {
        const unreachable: never = state
        return unreachable
      }
    }
  })()
  const refund =
    withPendingRefund && (state === "succeeded" || state === "partially_captured")
      ? [h.refund(1n, pendingRefundId)]
      : []
  return Effect.map(runCommands([...flow, ...refund]), (payment) => {
    expect(payment.intent.state).toBe(state)
    return payment
  })
}

const allowedFrom: Record<PaymentCommandTag, ReadonlyArray<PaymentState>> = {
  create_payment: [],
  attach_payment_method: ["requires_payment_method"],
  confirm_payment: ["requires_confirmation"],
  record_fraud_check: ["processing"],
  record_attempt: ["processing", "requires_action"],
  authorize_payment: ["processing", "requires_action"],
  require_action: ["processing"],
  complete_action: ["requires_action"],
  capture_payment: ["requires_capture", "partially_captured"],
  request_refund: ["succeeded", "partially_captured", "canceled"],
  settle_refund: ["succeeded", "partially_captured"],
  cancel_payment: [
    "requires_payment_method",
    "requires_confirmation",
    "processing",
    "requires_action",
    "requires_capture",
    "partially_captured",
    "recovering"
  ],
  fail_payment: [
    "requires_payment_method",
    "requires_confirmation",
    "processing",
    "requires_action",
    "recovering"
  ],
  schedule_recovery: ["processing"],
  resume_recovery: ["recovering"],
  recover_payment: ["processing", "requires_capture", "partially_captured"]
}

const errorFor: Record<PaymentCommandTag, PaymentError["_tag"]> = {
  create_payment: "InvalidTransition",
  attach_payment_method: "InvalidTransition",
  confirm_payment: "InvalidTransition",
  record_fraud_check: "InvalidTransition",
  record_attempt: "InvalidTransition",
  authorize_payment: "InvalidTransition",
  require_action: "InvalidTransition",
  complete_action: "InvalidTransition",
  capture_payment: "InvalidTransition",
  request_refund: "InvalidTransition",
  settle_refund: "InvalidTransition",
  cancel_payment: "InvalidTransition",
  fail_payment: "InvalidTransition",
  schedule_recovery: "InvalidTransition",
  resume_recovery: "InvalidTransition",
  recover_payment: "InvalidTransition"
}

const stateAfter = (tag: PaymentCommandTag, state: PaymentState): PaymentState => {
  switch (tag) {
    case "create_payment":
      return state
    case "attach_payment_method":
      return "requires_confirmation"
    case "confirm_payment":
      return "processing"
    case "record_fraud_check":
      return state
    case "record_attempt":
      return state
    case "authorize_payment":
      return "requires_capture"
    case "require_action":
      return "requires_action"
    case "complete_action":
      return "processing"
    case "capture_payment":
      return "partially_captured"
    case "request_refund":
      return state
    case "settle_refund":
      return state
    case "cancel_payment":
      return "canceled"
    case "fail_payment":
      return "failed"
    case "schedule_recovery":
      return "recovering"
    case "resume_recovery":
      return "processing"
    case "recover_payment":
      return "succeeded"
    default: {
      const unreachable: never = tag
      return unreachable
    }
  }
}

const sampleCommand = (tag: PaymentCommandTag, h: Harness): PaymentCommandType => {
  switch (tag) {
    case "create_payment":
      return h.createWithMethod(card)
    case "attach_payment_method":
      return h.attach(card)
    case "confirm_payment":
      return h.confirm()
    case "record_fraud_check":
      return h.recordFraudCheck()
    case "record_attempt":
      return h.recordAttempt(h.attempt("pending"))
    case "authorize_payment":
      return h.authorize(1n)
    case "require_action":
      return h.requireAction()
    case "complete_action":
      return h.completeAction()
    case "capture_payment":
      return h.capture(1n)
    case "request_refund":
      return h.refund(1n, refundIdAt(901))
    case "settle_refund":
      return h.settle(pendingRefundId, "succeeded")
    case "cancel_payment":
      return h.cancel()
    case "fail_payment":
      return h.fail(decline)
    case "schedule_recovery":
      return h.scheduleRecovery()
    case "resume_recovery":
      return h.resumeRecovery()
    case "recover_payment":
      return h.recover()
    default: {
      const unreachable: never = tag
      return unreachable
    }
  }
}

const pairs = PaymentCommand.flatMap((tag) => paymentStates.map((state) => ({ tag, state })))

it.effect.each(pairs)("$tag from $state", ({ tag, state }) =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build(state, h, true)
    const command = sampleCommand(tag, h)
    if (allowedFrom[tag].includes(state)) {
      const [next, events] = yield* transition(Option.some(payment), command)
      expect(next.intent.state).toBe(stateAfter(tag, state))
      expect(events).toHaveLength(1)
      expect(events[0]?.sequence).toBe(payment.lastSequence + 1)
      expect(events[0]?.intentId).toBe(intentId)
    } else {
      const error = yield* Effect.flip(transition(Option.some(payment), command))
      expect(error._tag).toBe(errorFor[tag])
    }
  })
)

it.effect("folds an attached method into requires_confirmation", () =>
  Effect.gen(function* () {
    const h = harness()
    const [created, createdEvents] = yield* transition(Option.none(), h.createWithoutMethod())
    expect(created.intent.state).toBe("requires_payment_method")
    const [next, attachEvents] = yield* transition(Option.some(created), h.attach(card))
    expect(next.intent.state).toBe("requires_confirmation")

    // The log is the record of record: a payment read back from it must be
    // confirmable, not stuck waiting for a method it already has.
    const folded = Option.getOrThrow(fold([...createdEvents, ...attachEvents]))
    expect(folded.intent.state).toBe("requires_confirmation")
    expect(folded.intent.paymentMethod).toEqual(card)
    expect(folded.lastSequence).toBe(2)
  }))

it.effect("creates the first payment from an empty aggregate", () =>
  Effect.gen(function* () {
    const h = harness()
    const command = h.createWithMethod(card)
    const [payment, events] = yield* transition(Option.none(), command)
    expect(payment.intent.state).toBe("requires_confirmation")
    expect(payment.intent.amount.amount).toBe(10_000n)
    expect(payment.intent.attempts).toEqual([])
    expect(payment.authorized.amount).toBe(0n)
    expect(payment.captured.amount).toBe(0n)
    expect(events).toEqual([
      {
        _tag: "payment_created",
        eventId: command.eventId,
        intentId,
        sequence: 1,
        occurredAt: command.occurredAt,
        merchantId: command.merchantId,
        amount: command.amount,
        captureMode: command.captureMode,
        paymentMethod: card,
        metadata: {}
      }
    ])
  })
)

it.effect("rejects a command that needs a payment when none exists", () =>
  Effect.gen(function* () {
    const h = harness()
    const error = yield* Effect.flip(transition(Option.none(), h.confirm()))
    expect(error).toMatchObject({ _tag: "PaymentNotFound", paymentId: intentId })
  })
)

it.effect("rejects a capture beyond the authorized remainder", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("requires_capture", h, false)
    const error = yield* Effect.flip(transition(Option.some(payment), h.capture(10_001n)))
    expect(error).toMatchObject({
      _tag: "AmountExceedsCapturable",
      requested: { amount: 10_001n },
      capturable: { amount: 10_000n }
    })
  })
)

it.effect("keeps multiple partial captures within the authorized amount", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("requires_capture", h, false)
    const [partial] = yield* transition(Option.some(payment), h.capture(6000n))
    expect(partial.captured.amount).toBe(6000n)
    expect(partial.intent.state).toBe("partially_captured")
    const error = yield* Effect.flip(transition(Option.some(partial), h.capture(4001n)))
    expect(error).toMatchObject({
      _tag: "AmountExceedsCapturable",
      capturable: { amount: 4000n }
    })
    const [complete, events] = yield* transition(Option.some(partial), h.capture(4000n))
    expect(complete.captured.amount).toBe(10_000n)
    expect(complete.intent.state).toBe("succeeded")
    expect(events[0]?._tag).toBe("payment_captured")
  })
)

it.effect("rejects a refund beyond the captured amount", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("succeeded", h, false)
    const error = yield* Effect.flip(transition(Option.some(payment), h.refund(10_001n, refundIdAt(902))))
    expect(error).toMatchObject({
      _tag: "AmountExceedsCapturable",
      capturable: { amount: 10_000n }
    })
  })
)

it.effect("reserves pending refunds against the captured amount", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("succeeded", h, false)
    const [pending] = yield* transition(Option.some(payment), h.refund(4000n, refundIdAt(903)))
    const error = yield* Effect.flip(transition(Option.some(pending), h.refund(6001n, refundIdAt(904))))
    expect(error).toMatchObject({
      _tag: "AmountExceedsCapturable",
      capturable: { amount: 6000n }
    })
  })
)

it.effect("releases the reservation when a refund fails", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("succeeded", h, false)
    const [pending] = yield* transition(Option.some(payment), h.refund(10_000n, refundIdAt(905)))
    const [failed] = yield* transition(Option.some(pending), h.settle(refundIdAt(905), "failed"))
    const [retried] = yield* transition(Option.some(failed), h.refund(10_000n, refundIdAt(906)))
    expect(retried.refunds).toHaveLength(2)
  })
)

it.effect("rejects a second refund with the same id", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("succeeded", h, false)
    const [pending] = yield* transition(Option.some(payment), h.refund(1000n, refundIdAt(907)))
    const error = yield* Effect.flip(transition(Option.some(pending), h.refund(1000n, refundIdAt(907))))
    expect(error).toMatchObject({ _tag: "IdempotencyConflict", key: refundIdAt(907) })
  })
)

it.effect("settles a refund once", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("succeeded", h, false)
    const [pending] = yield* transition(Option.some(payment), h.refund(1000n, refundIdAt(908)))
    const [settled] = yield* transition(Option.some(pending), h.settle(refundIdAt(908), "succeeded"))
    expect(settled.refunds[0]?.state).toBe("succeeded")
    const error = yield* Effect.flip(transition(Option.some(settled), h.settle(refundIdAt(908), "failed")))
    expect(error).toMatchObject({ _tag: "InvalidTransition", from: "succeeded", to: "failed" })
  })
)

it.effect("settles a refund on a partially captured payment", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("partially_captured", h, false)
    const [pending] = yield* transition(Option.some(payment), h.refund(1000n, refundIdAt(909)))
    const [settled, events] = yield* transition(Option.some(pending), h.settle(refundIdAt(909), "succeeded"))
    expect(settled.refunds[0]?.state).toBe("succeeded")
    expect(events[0]?._tag).toBe("refund_recorded")
  })
)

it.effect("rejects settling a refund on a payment that was never captured", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("requires_capture", h, false)
    const error = yield* Effect.flip(transition(Option.some(payment), h.settle(pendingRefundId, "succeeded")))
    expect(error).toMatchObject({ _tag: "InvalidTransition", from: "requires_capture", to: "succeeded" })
  })
)

it.effect("rejects settling a refund after the payment was canceled", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("canceled", h, false)
    const [pending] = yield* transition(Option.some(payment), h.refund(1000n, refundIdAt(910)))
    const error = yield* Effect.flip(transition(Option.some(pending), h.settle(refundIdAt(910), "succeeded")))
    expect(error).toMatchObject({ _tag: "InvalidTransition", from: "canceled", to: "succeeded" })
  })
)

it.effect("rejects settling a refund when the aggregate has no captured amount", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("succeeded", h, false)
    const [pending] = yield* transition(Option.some(payment), h.refund(1000n, refundIdAt(911)))
    const uncaptured = { ...pending, captured: zero(pending.intent.amount.currency) }
    const error = yield* Effect.flip(transition(Option.some(uncaptured), h.settle(refundIdAt(911), "succeeded")))
    expect(error._tag).toBe("InvalidTransition")
  })
)

it.effect("rejects an amount in another currency", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("requires_capture", h, false)
    const error = yield* Effect.flip(
      transition(Option.some(payment), {
        _tag: "capture_payment",
        intentId,
        eventId: eventIdAt(5000),
        occurredAt: timestampAt(500),
        amount: usd(1n)
      })
    )
    expect(error._tag).toBe("ValidationFailed")
  })
)

it.effect("rejects a non-positive amount", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("requires_capture", h, false)
    const error = yield* Effect.flip(transition(Option.some(payment), h.capture(0n)))
    expect(error._tag).toBe("ValidationFailed")
  })
)

it.effect("rejects an authorization above the payment amount", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("processing", h, false)
    const error = yield* Effect.flip(transition(Option.some(payment), h.authorize(10_001n)))
    expect(error).toMatchObject({
      _tag: "AmountExceedsCapturable",
      capturable: { amount: 10_000n }
    })
  })
)

it.effect("rejects an attempt recorded for another payment", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("processing", h, false)
    const attempt = { ...h.attempt("pending"), intentId: paymentIdAt(777) }
    const error = yield* Effect.flip(transition(Option.some(payment), h.recordAttempt(attempt)))
    expect(error._tag).toBe("ValidationFailed")
  })
)

it.effect("does not fail a payment after authorization", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* build("requires_capture", h, false)
    const error = yield* Effect.flip(transition(Option.some(payment), h.fail(decline)))
    expect(error).toMatchObject({ _tag: "InvalidTransition", from: "requires_capture", to: "failed" })
  })
)

type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

const transitionErrorIsClosed: Exact<Effect.Error<ReturnType<typeof transition>>, PaymentError> = true
const transitionNeedsNoServices: Exact<Effect.Services<ReturnType<typeof transition>>, never> = true
const foldReturnsAnOption: Exact<ReturnType<typeof fold>, Option.Option<Payment>> = true
const postReturnsEntries: Exact<ReturnType<typeof post>, ReadonlyArray<LedgerEntry>> = true

it.effect("declares a closed error channel, no services and pure fold and post", () =>
  Effect.sync(() => {
    expect(transitionErrorIsClosed).toBe(true)
    expect(transitionNeedsNoServices).toBe(true)
    expect(foldReturnsAnOption).toBe(true)
    expect(postReturnsEntries).toBe(true)
  })
)
