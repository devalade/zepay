import { Effect, Option, Schema } from "effect"
import type {
  DomainError,
  Money,
  NextAction,
  PaymentAttempt,
  PaymentId,
  PaymentIntent,
  RefundId,
  Timestamp
} from "@zepay/domain"
import { ConnectorDeclined, PaymentId as PaymentIdSchema } from "@zepay/domain"
import { fold, outcomeOfError, transition } from "@zepay/core"
import type { Payment, PaymentCommand, RoutingOutcome } from "@zepay/core"
import type { ConnectorSyncStatus, DisputeWebhookEvent, WebhookEvent } from "@zepay/connectors"
import type { PaymentDeps } from "../payments/deps.ts"
import { commitLearned } from "../payments/learn.ts"
import { commit } from "../payments/persist.ts"
import { saveDispute } from "../db/verdicts.ts"
import { paymentLinkOfEvent, projectReferences } from "./references.ts"
import type { PspEventMessage } from "./messages.ts"

/**
 * What a provider event asks the payment to do. A pure plan of steps keeps the
 * "which webhook means which transition" rule in one testable place; the apply
 * loop is the only thing that touches state.
 */
export type Step =
  | { readonly _tag: "complete_action" }
  | { readonly _tag: "settle_attempt"; readonly attempt: PaymentAttempt }
  | { readonly _tag: "authorize"; readonly amount: Money }
  | { readonly _tag: "capture"; readonly amount: Money }
  | { readonly _tag: "fail"; readonly error: DomainError }
  | { readonly _tag: "cancel" }
  | { readonly _tag: "require_action"; readonly nextAction: NextAction }
  | { readonly _tag: "settle_refund"; readonly refundId: RefundId; readonly state: "succeeded" | "failed" }

/**
 * A challenge leaves the attempt recorded `pending`, so the event that names the
 * provider's answer is the only place its result settles. Without this the
 * attempt keeps saying `pending` on a payment that holds an authorized amount,
 * and every later capture or refund finds no authorized attempt to work from.
 */
const settleAttempt = (payment: Payment, at: Timestamp): ReadonlyArray<Step> => {
  const attempt = payment.intent.attempts.at(-1)
  if (attempt === undefined || attempt.result !== "pending") {
    return []
  }
  // A challenge step planned ahead of this one clears the action, so the settled
  // attempt must not carry it back.
  const { nextAction: _nextAction, ...settled } = attempt
  return [{ _tag: "settle_attempt", attempt: { ...settled, result: "authorized", updatedAt: at } }]
}

const authorizeFor = (payment: Payment, amount: Money, at: Timestamp): ReadonlyArray<Step> => {
  switch (payment.intent.state) {
    case "processing":
      return [...settleAttempt(payment, at), { _tag: "authorize", amount }]
    case "requires_action":
      return [{ _tag: "complete_action" }, ...settleAttempt(payment, at), { _tag: "authorize", amount }]
    default:
      return []
  }
}

const terminal = (payment: Payment): boolean =>
  payment.intent.state === "succeeded" ||
  payment.intent.state === "canceled" ||
  payment.intent.state === "failed"

// `fail_payment` and `cancel_payment` only accept these states, so an event that
// arrives after a capture is left alone instead of logging a transition warning.
const openFor = (payment: Payment): boolean => {
  switch (payment.intent.state) {
    case "requires_payment_method":
    case "requires_confirmation":
    case "processing":
    case "requires_action":
      return true
    default:
      return false
  }
}

const declineOf = (status: Extract<ConnectorSyncStatus, { readonly _tag: "declined" }>): ConnectorDeclined =>
  new ConnectorDeclined({
    declineCode: status.declineCode,
    rawCode: status.rawCode,
    rawMessage: status.rawMessage
  })

/**
 * A provider event may describe a state the payment already reached, because the
 * API path and the webhook path race. Each branch plans only the steps still
 * missing, so a redelivery or an out-of-order event settles on the same state
 * instead of failing.
 */
export const stepsFor = (
  payment: Payment,
  status: ConnectorSyncStatus,
  at: Timestamp
): ReadonlyArray<Step> => {
  switch (status._tag) {
    case "pending":
      return []
    case "requires_action":
      return payment.intent.state === "processing"
        ? [{ _tag: "require_action", nextAction: status.nextAction }]
        : []
    case "authorized":
      return authorizeFor(payment, status.amount, at)
    case "captured":
    case "partially_captured": {
      const target = status._tag === "captured" ? status.amount : status.capturedAmount
      const captured = payment.captured
      if (terminal(payment) || captured.currency !== target.currency || target.amount <= captured.amount) {
        return []
      }
      const remaining: Money = { currency: target.currency, amount: target.amount - captured.amount }
      return [...authorizeFor(payment, target, at), { _tag: "capture", amount: remaining }]
    }
    case "declined":
      return openFor(payment) ? [{ _tag: "fail", error: declineOf(status) }] : []
    case "canceled":
      return terminal(payment) ? [] : [{ _tag: "cancel" }]
    default: {
      const unreachable: never = status
      return unreachable
    }
  }
}

/**
 * A refund webhook carries the refund reference, not the id Zepay chose, and no
 * refund reference is projected yet. A single pending refund of the same amount
 * identifies it; two identical pending refunds are ambiguous, so the event is
 * recorded and left alone rather than guessed at.
 */
export const refundStepsFor = (
  payment: Payment,
  event: Extract<WebhookEvent, { readonly _tag: "refund" }>
): ReadonlyArray<Step> => {
  if (event.status === "pending") {
    return []
  }
  const candidates = payment.refunds.filter(
    (refund) =>
      refund.state === "pending" &&
      refund.amount.currency === event.amount.currency &&
      refund.amount.amount === event.amount.amount
  )
  const refund = candidates.length === 1 ? candidates[0] : undefined
  return refund === undefined ? [] : [{ _tag: "settle_refund", refundId: refund.id, state: event.status }]
}

export interface ApplyContext {
  readonly deps: PaymentDeps
  readonly sql: SqlStorage
  /** The shell settles a subscription when this payment is its first payment. */
  readonly onSettled?: (intent: PaymentIntent) => Effect.Effect<void>
}

export type ApplyResult =
  | { readonly outcome: "applied"; readonly steps: number }
  | { readonly outcome: "duplicate" }
  | { readonly outcome: "unmatched"; readonly reason: string }
  | { readonly outcome: "ignored"; readonly reason: string }

const prepare = (sql: SqlStorage): void => {
  sql.exec(
    `CREATE TABLE IF NOT EXISTS webhook_events (
       event_id TEXT PRIMARY KEY,
       connector_account_id TEXT NOT NULL,
       applied_at TEXT NOT NULL,
       outcome TEXT NOT NULL
     )`
  )
}

const referenceOf = (event: WebhookEvent) =>
  event._tag === "payment" ? event.reference : event.paymentReference

const seenBefore = (sql: SqlStorage, eventId: string): boolean =>
  sql.exec<{ event_id: string }>("SELECT event_id FROM webhook_events WHERE event_id = ?", eventId).toArray().length > 0

const record = (sql: SqlStorage, message: PspEventMessage, at: string, outcome: string): void => {
  sql.exec(
    "INSERT OR REPLACE INTO webhook_events (event_id, connector_account_id, applied_at, outcome) VALUES (?, ?, ?, ?)",
    message.event.eventId,
    message.connectorAccountId,
    at,
    outcome
  )
}

type Envelope = {
  readonly intentId: PaymentId
  readonly eventId: PaymentCommand["eventId"]
  readonly occurredAt: Timestamp
}

const commandOf = (step: Step, envelope: Envelope): PaymentCommand => {
  switch (step._tag) {
    case "complete_action":
      return { _tag: "complete_action", ...envelope }
    case "settle_attempt":
      return { _tag: "record_attempt", ...envelope, attempt: step.attempt }
    case "authorize":
      return { _tag: "authorize_payment", ...envelope, amount: step.amount }
    case "capture":
      return { _tag: "capture_payment", ...envelope, amount: step.amount }
    case "fail":
      return { _tag: "fail_payment", ...envelope, error: step.error }
    case "cancel":
      return { _tag: "cancel_payment", ...envelope }
    case "require_action":
      return { _tag: "require_action", ...envelope, nextAction: step.nextAction }
    case "settle_refund":
      return { _tag: "settle_refund", ...envelope, refundId: step.refundId, state: step.state }
    default: {
      const unreachable: never = step
      return unreachable
    }
  }
}

/** How the shopper's answer ended, or undefined while it is still open or was called off. */
const taughtBy = (status: ConnectorSyncStatus): { readonly outcome?: RoutingOutcome } | undefined => {
  switch (status._tag) {
    case "authorized":
    case "captured":
    case "partially_captured":
      return { outcome: "success" }
    case "declined": {
      const outcome = outcomeOfError(declineOf(status))
      return outcome === undefined ? {} : { outcome }
    }
    case "pending":
    case "requires_action":
    case "canceled":
      return undefined
  }
}

const learnFrom = (deps: PaymentDeps, payment: Payment, event: WebhookEvent): Effect.Effect<void> => {
  const attempt = payment.intent.attempts.at(-1)
  const taught = event._tag === "payment" ? taughtBy(event.status) : undefined
  if (attempt === undefined || taught === undefined) {
    return Effect.void
  }
  const key = deps.store.takeAwaited(attempt.id)
  return key === undefined || taught.outcome === undefined
    ? Effect.void
    : commitLearned(deps.routerStats(payment.intent.merchantId), [{ key, outcome: taught.outcome }], new Map())
}

/** A dispute leaves the payment as it is, and is remembered for the shopper's next one. */
const rememberDispute = (
  deps: PaymentDeps,
  intent: PaymentIntent,
  event: DisputeWebhookEvent,
  at: string
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const method = intent.paymentMethod
    const card = method?._tag === "card" ? yield* deps.cardFingerprint(intent.merchantId, method.token) : Option.none()
    yield* saveDispute(
      deps.db,
      { intent, mode: deps.store.keyMode() ?? "test", card: Option.getOrUndefined(card), at },
      event.status === "won" ? undefined : event.status,
      event.fraud
    )
  })

/**
 * Applies one verified provider event to the payment's DO through the same
 * command path the API uses. The provider event id is recorded once the steps
 * settle, so a crash between the two only re-runs a plan that now has nothing
 * left to do.
 */
export const applyPspEvent = Effect.fn("applyPspEvent")(function* (
  context: ApplyContext,
  message: PspEventMessage,
  at: string
): Effect.fn.Return<ApplyResult> {
  const { deps, sql } = context
  const event = message.event
  prepare(sql)
  if (seenBefore(sql, event.eventId)) {
    return { outcome: "duplicate" } satisfies ApplyResult
  }
  const reference = referenceOf(event)
  const link = yield* paymentLinkOfEvent(deps.db, message.connectorAccountId, event)
  if (link === undefined) {
    return { outcome: "unmatched", reason: `no payment carries the reference ${reference}` } satisfies ApplyResult
  }
  const paymentId = yield* Schema.decodeUnknownEffect(PaymentIdSchema)(link.payment_id).pipe(Effect.orDie)
  const current = fold(deps.store.events())
  if (Option.isNone(current) || current.value.intent.id !== paymentId) {
    return { outcome: "unmatched", reason: `the payment ${paymentId} has no event log` } satisfies ApplyResult
  }
  if (event._tag === "dispute") {
    yield* rememberDispute(deps, current.value.intent, event, at)
    record(sql, message, at, "applied")
    return { outcome: "applied", steps: 0 } satisfies ApplyResult
  }
  const providerReference = event._tag === "payment" ? event.providerReference : undefined
  let adopted = false
  if (providerReference !== undefined) {
    // The reference the attempt already holds names it here, so the attempt a
    // late callback belongs to is the one that stored this event's reference.
    const references = deps.store.references()
    const owner =
      references.find((entry) => entry.reference === reference) ??
      references.find((entry) => entry.reference === providerReference)
    const attemptId = owner?.attemptId ?? current.value.intent.attempts.at(-1)?.id
    if (attemptId !== undefined) {
      deps.store.putReference({
        attemptId,
        connectorAccountId: message.connectorAccountId,
        reference: providerReference
      })
      adopted = true
    }
  }
  const steps =
    event._tag === "payment"
      ? stepsFor(current.value, event.status, event.occurredAt)
      : refundStepsFor(current.value, event)
  if (steps.length === 0) {
    if (adopted) {
      yield* projectReferences(
        deps.db,
        current.value.intent.merchantId,
        current.value.intent.id,
        deps.store.references(),
        at
      )
    }
    record(sql, message, at, "no-op")
    return { outcome: "applied", steps: 0 } satisfies ApplyResult
  }
  let payment = current.value
  for (const step of steps) {
    const outcome = yield* Effect.result(
      Effect.gen(function* () {
        const command = commandOf(step, {
          intentId: payment.intent.id,
          eventId: yield* deps.ids.eventId(),
          occurredAt: event.occurredAt
        })
        const [next, events] = yield* transition(Option.some(payment), command)
        yield* commit(deps, Option.some(payment), next, events)
        return next
      })
    )
    if (outcome._tag === "Failure") {
      yield* Effect.logWarning(
        `psp webhook step ${step._tag} did not apply to ${payment.intent.id}: ${outcome.failure._tag}`
      )
      record(sql, message, at, `stopped at ${step._tag}: ${outcome.failure._tag}`)
      return { outcome: "ignored", reason: outcome.failure._tag } satisfies ApplyResult
    }
    payment = outcome.success
  }
  yield* learnFrom(deps, payment, event)
  if (payment.intent.state === "succeeded" && context.onSettled !== undefined) {
    yield* context.onSettled(payment.intent)
  }
  record(sql, message, at, "applied")
  return { outcome: "applied", steps: steps.length } satisfies ApplyResult
})
