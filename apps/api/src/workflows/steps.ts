import { Clock, DateTime, Effect, Schema } from "effect"
import type { DomainError, PaymentId, PaymentIntent, PaymentState, Refund, RefundId } from "@zepay/domain"
import { PaymentId as PaymentIdSchema, RefundId as RefundIdSchema } from "@zepay/domain"
import { all, statement } from "../db/d1.ts"
import { intentOf, refundOf, requestHash, send } from "../payments/client.ts"
import { nowIso } from "../time.ts"

/**
 * How long an authorization may sit uncaptured before the sweep releases it.
 * Seven days is the house default: long enough for a delayed capture run to
 * land, short enough that a forgotten hold does not sit on a customer's limit.
 */
export const authorizationWindowMs = 7 * 24 * 60 * 60 * 1000

export const sweepLimit = 100

/**
 * The only errors worth a second call: the PSP never answered, so the request
 * may or may not have landed and a retry is a fresh attempt, not a duplicate.
 * A decline, an auth failure or a malformed request answers the same way twice.
 */
export const isTransientConnectorError = (error: DomainError): boolean =>
  error._tag === "ConnectorTimeout" ||
  error._tag === "ConnectorUnavailable" ||
  error._tag === "ConnectorRateLimited"

export const retryTransient = <A>(effect: Effect.Effect<A, DomainError>): Effect.Effect<A, DomainError> =>
  Effect.retry(effect, { times: 1, while: isTransientConnectorError })

const paymentIdOf = (value: string): Effect.Effect<PaymentId> =>
  Schema.decodeUnknownEffect(PaymentIdSchema)(value).pipe(Effect.orDie)

const refundIdOf = (value: string): Effect.Effect<RefundId> =>
  Schema.decodeUnknownEffect(RefundIdSchema)(value).pipe(Effect.orDie)

const readIntent = (env: Env, paymentId: PaymentId): Effect.Effect<PaymentIntent, DomainError> =>
  Effect.flatMap(send(env, paymentId, { _tag: "get", paymentId }), intentOf)

const cutoffIso = (windowMs: number): Effect.Effect<string> =>
  Effect.map(Clock.currentTimeMillis, (nowMillis) =>
    DateTime.formatIso(DateTime.makeUnsafe(nowMillis - windowMs))
  )

export interface CaptureOutcome {
  readonly outcome: "captured" | "skipped"
  readonly state: string
}

/**
 * Captures what a manual authorization still holds. Runs through the capture
 * command, so the hold, the attempt reference and the ledger move exactly as
 * they do for `POST /v1/payments/:id/capture`.
 */
export const captureDue = Effect.fn("workflows.captureDue")(function* (
  env: Env,
  paymentId: PaymentId
): Effect.fn.Return<CaptureOutcome, DomainError> {
  const authorized = yield* retryTransient(readIntent(env, paymentId))
  if (authorized.state !== "requires_capture" && authorized.state !== "partially_captured") {
    return { outcome: "skipped", state: authorized.state }
  }
  const key = `delayed-capture:${paymentId}`
  const capture = Effect.gen(function* () {
    const result = yield* send(env, paymentId, {
      _tag: "capture",
      paymentId,
      idempotencyKey: key,
      requestHash: yield* requestHash(key),
      now: yield* nowIso
    })
    const captured = yield* intentOf(result)
    return { outcome: "captured", state: captured.state } as const
  })
  return yield* retryTransient(capture).pipe(
    // Another writer captured or canceled between the read and the command. The
    // intended end state is "captured", and it already holds.
    Effect.catchTags({
      InvalidTransition: (error): Effect.Effect<CaptureOutcome, DomainError> =>
        Effect.succeed<CaptureOutcome>({ outcome: "skipped", state: error.from }),
      AmountExceedsCapturable: (): Effect.Effect<CaptureOutcome, DomainError> =>
        Effect.map(
          readIntent(env, paymentId),
          (fresh) => ({ outcome: "skipped", state: fresh.state })
        )
    })
  )
})

export interface VoidOutcome {
  readonly paymentId: string
  readonly outcome: "voided" | "skipped" | "failed"
  readonly state?: string
  readonly error?: string
}

interface StaleRow {
  readonly id: string
}

/**
 * Reads the authorizations the projection says have waited past the window. A
 * payment still in `requires_capture` has not moved since its authorization, so
 * its projection timestamp is the authorization instant. The projection is best
 * effort, so every candidate is re-checked against its Durable Object before
 * anything is voided.
 */
export const staleAuthorizations = (
  db: D1Database,
  cutoff: string,
  limit: number
): Effect.Effect<ReadonlyArray<PaymentId>> =>
  Effect.flatMap(
    all<StaleRow>("workflows.staleAuthorizations", () =>
      statement(
        db,
        "SELECT id FROM payments WHERE state = 'requires_capture' AND updated_at <= ? ORDER BY updated_at ASC LIMIT ?",
        cutoff,
        limit
      ).all<StaleRow>()
    ),
    (rows) => Effect.forEach(rows, (row) => paymentIdOf(row.id))
  )

const voidAuthorization = (env: Env, paymentId: PaymentId): Effect.Effect<PaymentState, DomainError> =>
  Effect.gen(function* () {
    const key = `auto-void:${paymentId}`
    const result = yield* retryTransient(
      send(env, paymentId, {
        _tag: "cancel",
        paymentId,
        reason: JSON.stringify({ reason: "authorization expired before capture" }),
        idempotencyKey: key,
        requestHash: yield* requestHash(key),
        now: yield* nowIso
      })
    )
    return (yield* intentOf(result)).state
  })

/**
 * Voids each stale authorization through the cancel command, which releases the
 * hold at the PSP. The command's idempotency key is derived from the payment,
 * so a second sweep replays the first answer instead of voiding twice, and a
 * payment that was captured or canceled meanwhile answers "skipped".
 */
export const voidExpiredAuthorizations = Effect.fn("workflows.voidExpiredAuthorizations")(function* (
  env: Env,
  options: { readonly windowMs: number; readonly limit: number }
): Effect.fn.Return<ReadonlyArray<VoidOutcome>> {
  const cutoff = yield* cutoffIso(options.windowMs)
  const stale = yield* staleAuthorizations(env.DB, cutoff, options.limit)
  const outcomes: Array<VoidOutcome> = []
  for (const paymentId of stale) {
    const outcome = yield* voidAuthorization(env, paymentId).pipe(
      Effect.map((state): VoidOutcome => ({ paymentId, outcome: "voided", state })),
      Effect.catchTags({
        InvalidTransition: (error): Effect.Effect<VoidOutcome, never> =>
          Effect.succeed<VoidOutcome>({ paymentId, outcome: "skipped", state: error.from }),
        PaymentNotFound: (): Effect.Effect<VoidOutcome, never> =>
          Effect.succeed<VoidOutcome>({ paymentId, outcome: "skipped" })
      }),
      // One payment that cannot be voided must not stop the sweep: the rest of
      // the list is unrelated money, and the next run retries this one.
      Effect.catch((error): Effect.Effect<VoidOutcome, never> =>
        Effect.succeed<VoidOutcome>({ paymentId, outcome: "failed", error: error._tag })
      )
    )
    outcomes.push(outcome)
  }
  return outcomes
})

export interface RefundSyncOutcome {
  readonly refundId: string
  readonly state: Refund["state"]
  readonly error?: string
}

interface PendingRefundRow {
  readonly id: string
  readonly intent_id: string
}

export const pendingRefunds = (
  db: D1Database,
  limit: number
): Effect.Effect<ReadonlyArray<{ readonly refundId: string; readonly paymentId: string }>> =>
  Effect.map(
    all<PendingRefundRow>("workflows.pendingRefunds", () =>
      statement(
        db,
        "SELECT id, intent_id FROM refunds WHERE state = 'pending' ORDER BY created_at ASC LIMIT ?",
        limit
      ).all<PendingRefundRow>()
    ),
    (rows) => rows.map((row) => ({ refundId: row.id, paymentId: row.intent_id }))
  )

/**
 * Reconciles one refund through the payment's command path. The DO decides
 * whether the PSP already holds a refund reference for it, asks the PSP again
 * only when the reference is missing, and settles the refund when the answer is
 * terminal.
 */
export const reconcileRefund = (
  env: Env,
  input: { readonly paymentId: PaymentId; readonly refundId: RefundId; readonly round: number }
): Effect.Effect<Refund, DomainError> =>
  Effect.gen(function* () {
    const key = `refund-sync:${input.refundId}:${input.round}`
    const result = yield* retryTransient(
      send(env, input.paymentId, {
        _tag: "syncRefund",
        paymentId: input.paymentId,
        refundId: input.refundId,
        idempotencyKey: key,
        requestHash: yield* requestHash(key),
        now: yield* nowIso
      })
    )
    return yield* refundOf(result)
  })

/**
 * One reconciliation pass over every refund the read model still shows as
 * pending. A refund the PSP has not decided stays pending, and the caller
 * decides whether to look again.
 */
export const syncPendingRefunds = Effect.fn("workflows.syncPendingRefunds")(function* (
  env: Env,
  round: number,
  limit: number
): Effect.fn.Return<ReadonlyArray<RefundSyncOutcome>> {
  const pending = yield* pendingRefunds(env.DB, limit)
  const outcomes: Array<RefundSyncOutcome> = []
  for (const candidate of pending) {
    const paymentId = yield* paymentIdOf(candidate.paymentId)
    const refundId = yield* refundIdOf(candidate.refundId)
    const outcome = yield* reconcileRefund(env, { paymentId, refundId, round }).pipe(
      Effect.map((refund): RefundSyncOutcome => ({ refundId: refund.id, state: refund.state })),
      // The refund is untouched, so it is still pending; the error says why this
      // pass could not settle it.
      Effect.catch((error): Effect.Effect<RefundSyncOutcome, never> =>
        Effect.succeed<RefundSyncOutcome>({
          refundId: candidate.refundId,
          state: "pending",
          error: error._tag
        })
      )
    )
    outcomes.push(outcome)
  }
  return outcomes
})
