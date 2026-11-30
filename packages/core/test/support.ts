import {
  AttemptId,
  ConnectorAccountId,
  ConnectorDeclined,
  EventId,
  MerchantId,
  PaymentId,
  RefundId,
  Timestamp,
  TokenId,
  makeMoney
} from "@zepay/domain"
import type {
  AttemptResult,
  CaptureMode,
  DomainError,
  FraudCheck,
  Money,
  NextAction,
  PaymentAttempt,
  PaymentMethod,
  PaymentState,
  Recovery
} from "@zepay/domain"
import { Effect, Option, Schema } from "effect"
import { expect } from "vitest"
import { capturable, refundable } from "../src/payment/state.ts"
import type { Payment } from "../src/payment/state.ts"
import { transition } from "../src/payment/transition.ts"
import type { PaymentError } from "@zepay/domain"
import { post } from "../src/ledger/ledger.ts"
import type { LedgerEntry } from "../src/ledger/ledger.ts"
import type {
  AttachPaymentMethodCommand,
  AuthorizePaymentCommand,
  CancelPaymentCommand,
  CapturePaymentCommand,
  CompleteActionCommand,
  ConfirmPaymentCommand,
  CreatePaymentCommand,
  RecordFraudCheckCommand,
  FailPaymentCommand,
  PaymentCommand,
  RecordAttemptCommand,
  RecoverPaymentCommand,
  RequestRefundCommand,
  RequireActionCommand,
  ResumeRecoveryCommand,
  ScheduleRecoveryCommand,
  SettleRefundCommand,
  SettledRefundState
} from "../src/payment/commands.ts"

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

const ulidBody = (index: number): string => {
  let value = BigInt(index)
  let body = ""
  for (let position = 0; position < 26; position += 1) {
    body = `${CROCKFORD.charAt(Number(value % 32n))}${body}`
    value = value / 32n
  }
  return body
}

export const paymentIdAt = (index: number): PaymentId =>
  Schema.decodeSync(PaymentId)(`pay_${ulidBody(index)}`)

export const merchantIdAt = (index: number): MerchantId =>
  Schema.decodeSync(MerchantId)(`mer_${ulidBody(index)}`)

export const connectorAccountIdAt = (index: number): ConnectorAccountId =>
  Schema.decodeSync(ConnectorAccountId)(`ca_${ulidBody(index)}`)

export const attemptIdAt = (index: number): AttemptId =>
  Schema.decodeSync(AttemptId)(`att_${ulidBody(index)}`)

export const tokenIdAt = (index: number): TokenId =>
  Schema.decodeSync(TokenId)(`tok_${ulidBody(index)}`)

export const eventIdAt = (index: number): EventId =>
  Schema.decodeSync(EventId)(`evt_${ulidBody(index)}`)

export const refundIdAt = (index: number): RefundId =>
  Schema.decodeSync(RefundId)(`ref_${ulidBody(index)}`)

const BASE_MILLIS = Date.UTC(2026, 10, 28, 10, 0, 0)

export const timestampAt = (minute: number): Timestamp =>
  Schema.decodeSync(Timestamp)(new Date(BASE_MILLIS + minute * 60_000).toISOString())

export const ngn = (amount: bigint): Money => makeMoney(amount, "NGN")

export const usd = (amount: bigint): Money => makeMoney(amount, "USD")

export const card: PaymentMethod = { _tag: "card", token: tokenIdAt(1) }

export const otp: NextAction = { _tag: "display_otp", message: "enter the code" }

export const redirect: NextAction = { _tag: "redirect_to_url", url: "https://3ds.example.test/challenge" }

export const decline: DomainError = new ConnectorDeclined({
  declineCode: "insufficient_funds",
  rawCode: "51",
  rawMessage: "Insufficient funds"
})

export const intentId = paymentIdAt(100)
export const merchantId = merchantIdAt(101)
export const connectorId = connectorAccountIdAt(102)
export const attemptId = attemptIdAt(103)

export interface Harness {
  readonly createWithMethod: (method: PaymentMethod, amount?: bigint) => CreatePaymentCommand
  readonly createWithoutMethod: (amount?: bigint) => CreatePaymentCommand
  readonly attach: (method: PaymentMethod) => AttachPaymentMethodCommand
  readonly confirm: () => ConfirmPaymentCommand
  readonly recordFraudCheck: (check?: FraudCheck) => RecordFraudCheckCommand
  readonly attempt: (result?: AttemptResult) => PaymentAttempt
  readonly recordAttempt: (attempt: PaymentAttempt) => RecordAttemptCommand
  readonly authorize: (amount?: bigint) => AuthorizePaymentCommand
  readonly requireAction: (nextAction?: NextAction) => RequireActionCommand
  readonly completeAction: () => CompleteActionCommand
  readonly capture: (amount: bigint) => CapturePaymentCommand
  readonly refund: (amount: bigint, id: RefundId) => RequestRefundCommand
  readonly refundWithReason: (amount: bigint, reason: string, id: RefundId) => RequestRefundCommand
  readonly settle: (id: RefundId, state: SettledRefundState) => SettleRefundCommand
  readonly cancel: () => CancelPaymentCommand
  readonly cancelWithReason: (reason: string) => CancelPaymentCommand
  readonly fail: (error: DomainError) => FailPaymentCommand
  readonly scheduleRecovery: (recovery?: Recovery) => ScheduleRecoveryCommand
  readonly resumeRecovery: () => ResumeRecoveryCommand
  readonly recover: (amount?: bigint) => RecoverPaymentCommand
}

const buildAttempt = (result: AttemptResult = "pending"): PaymentAttempt => ({
  id: attemptId,
  intentId,
  connectorAccountId: connectorId,
  result,
  createdAt: timestampAt(0),
  updatedAt: timestampAt(0)
})

export const harness = (captureMode: CaptureMode = "manual"): Harness => {
  let events = 0
  let minutes = 0
  const eventId = (): EventId => {
    events += 1
    return eventIdAt(events)
  }
  const at = (): Timestamp => {
    minutes += 1
    return timestampAt(minutes)
  }
  const envelope = () => ({ intentId, eventId: eventId(), occurredAt: at() })
  return {
    createWithMethod: (method, amount = 10_000n) => ({
      _tag: "create_payment",
      ...envelope(),
      merchantId,
      amount: ngn(amount),
      captureMode,
      paymentMethod: method,
      metadata: {}
    }),
    createWithoutMethod: (amount = 10_000n) => ({
      _tag: "create_payment",
      ...envelope(),
      merchantId,
      amount: ngn(amount),
      captureMode,
      metadata: {}
    }),
    attach: (method) => ({ _tag: "attach_payment_method", ...envelope(), paymentMethod: method }),
    confirm: () => ({ _tag: "confirm_payment", ...envelope() }),
    recordFraudCheck: (check = {
      score: 0,
      decision: "allow",
      reasons: [],
      source: "builtin",
      checkedAt: timestampAt(0)
    }) => ({ _tag: "record_fraud_check", ...envelope(), check }),
    attempt: buildAttempt,
    recordAttempt: (recorded) => ({ _tag: "record_attempt", ...envelope(), attempt: recorded }),
    authorize: (amount = 10_000n) => ({ _tag: "authorize_payment", ...envelope(), amount: ngn(amount) }),
    requireAction: (nextAction = otp) => ({ _tag: "require_action", ...envelope(), nextAction }),
    completeAction: () => ({ _tag: "complete_action", ...envelope() }),
    capture: (amount) => ({ _tag: "capture_payment", ...envelope(), amount: ngn(amount) }),
    refund: (amount, id) => ({ _tag: "request_refund", ...envelope(), refundId: id, amount: ngn(amount) }),
    refundWithReason: (amount, reason, id) => ({
      _tag: "request_refund",
      ...envelope(),
      refundId: id,
      amount: ngn(amount),
      reason
    }),
    settle: (id, state) => ({ _tag: "settle_refund", ...envelope(), refundId: id, state }),
    cancel: () => ({ _tag: "cancel_payment", ...envelope() }),
    cancelWithReason: (reason) => ({ _tag: "cancel_payment", ...envelope(), reason }),
    fail: (error) => ({ _tag: "fail_payment", ...envelope(), error }),
    scheduleRecovery: (recovery = {
      startedAt: timestampAt(1),
      nextTryAt: timestampAt(60),
      tries: [{ at: timestampAt(1), connectorAccountId: connectorId, declineCode: "insufficient_funds" }]
    }) => ({ _tag: "schedule_recovery", ...envelope(), recovery }),
    resumeRecovery: () => ({ _tag: "resume_recovery", ...envelope() }),
    recover: (amount = 10_000n) => ({ _tag: "recover_payment", ...envelope(), amount: ngn(amount) })
  }
}

export const runCommands = (
  commands: ReadonlyArray<PaymentCommand>
): Effect.Effect<Payment, PaymentError> =>
  Effect.gen(function* () {
    let current = Option.none<Payment>()
    for (const command of commands) {
      const [next] = yield* transition(current, command)
      current = Option.some(next)
    }
    return Option.getOrThrow(current)
  })

export const postFlow = (
  commands: ReadonlyArray<PaymentCommand>
): Effect.Effect<ReadonlyArray<LedgerEntry>, PaymentError> =>
  Effect.gen(function* () {
    let current: Option.Option<Payment> = Option.none()
    const entries: Array<LedgerEntry> = []
    for (const command of commands) {
      const [next, emitted] = yield* transition(current, command)
      for (const event of emitted) {
        entries.push(...post(event, next))
      }
      current = Option.some(next)
    }
    return entries
  })

export const only = <A>(items: ReadonlyArray<A>): A => {
  expect(items).toHaveLength(1)
  return Option.getOrThrow(Option.fromUndefinedOr(items[0]))
}

export const first = <A>(items: ReadonlyArray<A>): A =>
  Option.getOrThrow(Option.fromUndefinedOr(items[0]))

export const StepSchema = Schema.Struct({
  kind: Schema.Literals([
    "confirm",
    "authorize",
    "require_action",
    "complete_action",
    "attempt",
    "capture",
    "refund",
    "settle",
    "cancel",
    "fail"
  ]),
  fraction: Schema.Int
})

export type Step = typeof StepSchema.Type

const portion = (available: Money, fraction: number): Money => {
  const bounded = BigInt(Math.min(Math.max(fraction, 1), 100))
  const candidate = (available.amount * bounded) / 100n
  const amount = candidate < 1n ? 1n : candidate
  return makeMoney(amount > available.amount ? available.amount : amount, available.currency)
}

const preAuthorizationStates = new Set<PaymentState>([
  "requires_payment_method",
  "requires_confirmation",
  "processing",
  "requires_action"
])

const captureCommand = (
  h: Harness,
  payment: Payment,
  step: Step
): Option.Option<PaymentCommand> => {
  const state = payment.intent.state
  if (state !== "requires_capture" && state !== "partially_captured") {
    return Option.none()
  }
  return Option.map(capturable(payment), (available) => h.capture(portion(available, step.fraction).amount))
}

const refundCommand = (
  h: Harness,
  payment: Payment,
  step: Step,
  refundId: RefundId
): Option.Option<PaymentCommand> => {
  const state = payment.intent.state
  if (state !== "succeeded" && state !== "partially_captured" && state !== "canceled") {
    return Option.none()
  }
  return Option.flatMap(refundable(payment), (available) =>
    available.amount < 1n
      ? Option.none()
      : Option.some(h.refund(portion(available, step.fraction).amount, refundId))
  )
}

const settleCommand = (h: Harness, payment: Payment, step: Step): Option.Option<PaymentCommand> => {
  const state = payment.intent.state
  if (state !== "succeeded" && state !== "partially_captured") {
    return Option.none()
  }
  const pending = payment.refunds.find((refund) => refund.state === "pending")
  if (pending === undefined) {
    return Option.none()
  }
  const outcome: SettledRefundState = step.fraction % 2 === 0 ? "succeeded" : "failed"
  return Option.some(h.settle(pending.id, outcome))
}

const requestedCommand = (
  h: Harness,
  payment: Payment,
  step: Step,
  refundId: RefundId
): Option.Option<PaymentCommand> => {
  const state = payment.intent.state
  switch (step.kind) {
    case "confirm":
      return state === "requires_confirmation" ? Option.some(h.confirm()) : Option.none()
    case "authorize":
      return state === "processing" || state === "requires_action"
        ? Option.some(h.authorize(portion(payment.intent.amount, step.fraction).amount))
        : Option.none()
    case "require_action":
      return state === "processing" ? Option.some(h.requireAction()) : Option.none()
    case "complete_action":
      return state === "requires_action" ? Option.some(h.completeAction()) : Option.none()
    case "attempt":
      return state === "processing" || state === "requires_action"
        ? Option.some(h.recordAttempt(h.attempt("pending")))
        : Option.none()
    case "capture":
      return captureCommand(h, payment, step)
    case "refund":
      return refundCommand(h, payment, step, refundId)
    case "settle":
      return settleCommand(h, payment, step)
    case "cancel":
      return state === "succeeded" || state === "failed" || state === "canceled"
        ? Option.none()
        : Option.some(h.cancel())
    case "fail":
      return preAuthorizationStates.has(state) ? Option.some(h.fail(decline)) : Option.none()
    default: {
      const unreachable: never = step.kind
      return unreachable
    }
  }
}

const advance = (
  h: Harness,
  payment: Payment,
  step: Step,
  refundId: RefundId
): Option.Option<PaymentCommand> => {
  switch (payment.intent.state) {
    case "requires_payment_method":
      return Option.some(h.attach(card))
    case "requires_confirmation":
      return Option.some(h.confirm())
    case "processing":
      return Option.some(h.authorize(portion(payment.intent.amount, step.fraction).amount))
    case "requires_action":
      return Option.some(h.completeAction())
    case "requires_capture":
      return captureCommand(h, payment, step)
    case "partially_captured": {
      const pending = settleCommand(h, payment, step)
      if (Option.isSome(pending)) {
        return pending
      }
      return step.fraction % 2 === 0
        ? captureCommand(h, payment, step)
        : refundCommand(h, payment, step, refundId)
    }
    case "succeeded": {
      const pending = settleCommand(h, payment, step)
      return Option.isSome(pending) ? pending : refundCommand(h, payment, step, refundId)
    }
    case "canceled":
      return refundCommand(h, payment, step, refundId)
    case "failed":
    case "recovering":
      return Option.none()
    default: {
      const unreachable: never = payment.intent.state
      return unreachable
    }
  }
}

export const interpret = (
  h: Harness,
  payment: Payment,
  step: Step,
  refundId: RefundId
): Option.Option<PaymentCommand> => {
  const requested = requestedCommand(h, payment, step, refundId)
  return Option.isSome(requested) ? requested : advance(h, payment, step, refundId)
}
