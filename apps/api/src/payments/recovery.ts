import { DateTime, Effect, Schema } from "effect"
import { Timestamp } from "@zepay/domain"
import type { DomainError, PaymentId, PaymentIntent } from "@zepay/domain"
import { paymentRow } from "../db/payments.ts"
import { intentOf, requestHash, send } from "./client.ts"

export interface RecoveryOutcome {
  readonly outcome: "recovered" | "waiting" | "failed" | "skipped"
  readonly nextTryAt?: string
  readonly paymentId: string
}

export interface RecoveryPlan {
  readonly state: PaymentIntent["state"]
  readonly nextTryAt?: string
}

export const recoveryPlanOf = (intent: PaymentIntent): RecoveryPlan => {
  const nextTryAt = intent.recovery?.nextTryAt
  return nextTryAt === undefined
    ? { state: intent.state }
    : { state: intent.state, nextTryAt: DateTime.formatIso(nextTryAt) }
}

const outcomeOf = (intent: PaymentIntent): RecoveryOutcome => {
  const plan = recoveryPlanOf(intent)
  switch (intent.state) {
    case "succeeded":
      return { outcome: "recovered", paymentId: intent.id }
    case "recovering":
      return plan.nextTryAt === undefined
        ? { outcome: "skipped", paymentId: intent.id }
        : { outcome: "waiting", nextTryAt: plan.nextTryAt, paymentId: intent.id }
    case "failed":
      return { outcome: "failed", paymentId: intent.id }
    case "canceled":
    case "requires_payment_method":
    case "requires_confirmation":
    case "processing":
    case "requires_action":
    case "requires_capture":
    case "partially_captured":
      return { outcome: "skipped", paymentId: intent.id }
    default: {
      const unreachable: never = intent.state
      return unreachable
    }
  }
}

const read = (env: Env, id: PaymentId): Effect.Effect<PaymentIntent, DomainError> =>
  Effect.flatMap(send(env, id, { _tag: "get", paymentId: id }), intentOf)

export const readRecoveryPlan = (env: Env, id: PaymentId): Effect.Effect<RecoveryPlan, DomainError> =>
  Effect.map(read(env, id), recoveryPlanOf)

/**
 * One planned try of a recovering payment. The DO owns the state and the
 * charge, so a workflow that wakes twice for the same instant, or a step the
 * runtime replays, answers with the payment instead of charging again.
 */
export const recoverPayment = (
  env: Env,
  id: PaymentId,
  at: string
): Effect.Effect<RecoveryOutcome, DomainError> =>
  Effect.gen(function* () {
    const before = yield* read(env, id)
    if (before.state !== "recovering") {
      return outcomeOf(before)
    }
    const stamp = DateTime.formatIso(Schema.decodeUnknownSync(Timestamp)(at))
    const key = `recovery:${id}:${stamp}`
    const keyMode = (yield* paymentRow(env.DB, before.merchantId, id))?.key_mode === "live" ? "live" : "test"
    const result = yield* send(env, id, {
      _tag: "retryRecovery",
      paymentId: id,
      keyMode,
      idempotencyKey: key,
      requestHash: yield* requestHash(key),
      now: stamp
    })
    return outcomeOf(yield* intentOf(result))
  })

/**
 * Starts the plan's workflow. A payment whose schedule could not start stays
 * recovering and visible, and the next request that touches it tries again.
 */
export const startRecovery = (env: Env, intent: PaymentIntent): Effect.Effect<void> => {
  if (intent.state !== "recovering") {
    return Effect.void
  }
  return Effect.tryPromise({
    try: () =>
      env.FLOWS.create({
        id: `recovery-${intent.id}`,
        params: { kind: "payment_recovery", paymentId: intent.id }
      }),
    catch: (cause) => (cause instanceof Error ? cause.message : String(cause))
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning(`recovery for ${intent.id} did not start: ${error}`)
    ),
    Effect.asVoid
  )
}
