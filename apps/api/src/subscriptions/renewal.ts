import { DateTime, Effect, Schema } from "effect"
import { PaymentCreateRequest } from "@zepay/api-spec"
import { IdGenerator, InvalidSubscriptionTransition, Timestamp, toPublicCode } from "@zepay/domain"
import type { DeclineCode, DomainError, Subscription, SubscriptionId } from "@zepay/domain"
import { addDays, isAtOrAfter, nextRecovery } from "@zepay/core"
import { findMerchant, hasLiveSecretKey } from "../db/merchants.ts"
import { intentOf, requestHash, send } from "../payments/client.ts"
import {
  endSubscription,
  missSubscription,
  readSubscription,
  renewSubscription
} from "./service.ts"

const decodeTimestamp = Schema.decodeUnknownSync(Timestamp)
const encodePaymentCreate = Schema.encodeSync(PaymentCreateRequest)

export interface RenewalOutcome {
  readonly outcome: "renewed" | "declined" | "ended" | "skipped" | "pending"
  readonly attempt: number
  readonly nextRetryAt?: string
  readonly graceEndsAt?: string
  readonly paymentId?: string
}

const skipped = (attempt = 0): RenewalOutcome => ({ outcome: "skipped", attempt })

const iso = (value: Timestamp): string => DateTime.formatIso(value)

/**
 * A renewal keeps the recovery plan's timing: the same fixed schedule, the same
 * fourteen-day window and the same stop at a hard decline. Only the grace
 * period caps it, because a renewal cannot be tried after the subscription ends.
 */
export const nextRenewalTry = (input: {
  readonly code: DeclineCode | undefined
  readonly tries: ReadonlyArray<Timestamp>
  readonly startedAt: Timestamp
  readonly declinedAt: Timestamp
  readonly country: string
  readonly graceEndsAt: Timestamp | undefined
}): Timestamp | undefined => {
  const decision =
    input.code === undefined
      ? ({ _tag: "retry", at: addDays(input.declinedAt, 1), differentAccount: false } as const)
      : nextRecovery({
          code: input.code,
          tries: input.tries,
          startedAt: input.startedAt,
          declinedAt: input.declinedAt,
          country: input.country
        })
  if (decision._tag === "stop") {
    return undefined
  }
  return input.graceEndsAt !== undefined && isAtOrAfter(decision.at, input.graceEndsAt)
    ? undefined
    : decision.at
}

const declinedRenewalsOf = (subscription: Subscription, renewals: ReadonlyArray<{ readonly periodIndex: number; readonly state: string; readonly createdAt: Timestamp }>) =>
  renewals.filter(
    (renewal) => renewal.periodIndex === subscription.periodIndex && renewal.state === "declined"
  )

/**
 * One renewal pass for a card subscription. The pass is idempotent by period
 * and attempt: the payment's idempotency key names both, and the Durable
 * Object refuses a second `renew` for the same payment.
 */
export const renewalAttempt = (
  env: Env,
  id: SubscriptionId,
  at: Timestamp
): Effect.Effect<RenewalOutcome, DomainError, IdGenerator> =>
  Effect.gen(function* () {
    const record = yield* readSubscription(env, id)
    const subscription = record.subscription
    if (subscription.state === "ended" || subscription.state === "incomplete") {
      return skipped()
    }
    if (subscription.state === "canceling") {
      yield* endSubscription(env, id, iso(at))
      return { outcome: "ended", attempt: 0 }
    }
    if (subscription.graceEndsAt !== undefined && isAtOrAfter(at, subscription.graceEndsAt)) {
      yield* endSubscription(env, id, iso(at))
      return { outcome: "ended", attempt: 0 }
    }
    if (subscription.methodKind !== "card" || !isAtOrAfter(at, subscription.currentPeriodEnd)) {
      return skipped()
    }
    if (subscription.cardToken === undefined) {
      return yield* Effect.fail(
        new InvalidSubscriptionTransition({ from: subscription.state, to: "active" })
      )
    }

    const attempt = record.renewals.filter(
      (renewal) => renewal.periodIndex === subscription.periodIndex && renewal.state === "declined"
    ).length
    const ids = yield* IdGenerator
    const paymentId = yield* ids.paymentId()
    const key = `sub-renew:${id}:${subscription.periodIndex}:${attempt}`
    const body = JSON.stringify(
      encodePaymentCreate({
        amount: subscription.amount,
        description: "Subscription renewal",
        paymentMethod: { _tag: "card", token: subscription.cardToken },
        confirm: true,
        metadata: {
          subscription_id: subscription.id,
          subscription_renewal: "true",
          renewal_period: String(subscription.periodIndex + 1)
        }
      })
    )
    const keyMode = (yield* hasLiveSecretKey(env.DB, subscription.merchantId)) ? "live" : "test"
    const charge = yield* Effect.result(
      send(env, paymentId, {
        _tag: "create",
        paymentId,
        merchantId: subscription.merchantId,
        request: body,
        keyMode,
        idempotencyKey: key,
        requestHash: yield* requestHash(key),
        now: iso(at)
      })
    )

    const declined = (errorCode: string, code: DeclineCode | undefined) =>
      Effect.gen(function* () {
        const missed = yield* missSubscription(env, id, {
          attempt,
          state: "declined",
          paymentId,
          errorCode,
          at: iso(at)
        })
        const history = declinedRenewalsOf(subscription, record.renewals)
        const merchant = yield* findMerchant(env.DB, subscription.merchantId)
        const next = nextRenewalTry({
          code,
          tries: [...history.map((renewal) => renewal.createdAt), at],
          startedAt: history[0]?.createdAt ?? at,
          declinedAt: at,
          country: merchant?.country ?? "NG",
          graceEndsAt: missed.subscription.graceEndsAt
        })
        const base: RenewalOutcome = { outcome: "declined", attempt, paymentId }
        const withGrace =
          missed.subscription.graceEndsAt === undefined
            ? base
            : { ...base, graceEndsAt: iso(missed.subscription.graceEndsAt) }
        return next === undefined ? withGrace : { ...withGrace, nextRetryAt: iso(next) }
      })

    if (charge._tag === "Failure") {
      return yield* declined(
        toPublicCode(charge.failure),
        charge.failure._tag === "ConnectorDeclined" ? charge.failure.declineCode : undefined
      )
    }
    const intent = yield* intentOf(charge.success)

    if (intent.state === "succeeded") {
      yield* renewSubscription(env, id, intent.id, iso(at))
      return { outcome: "renewed", attempt, paymentId: intent.id }
    }
    if (intent.state === "failed" || intent.state === "canceled") {
      const lastError = intent.attempts.at(-1)?.error
      return yield* declined(
        lastError === undefined ? "payment_failed" : toPublicCode(lastError),
        lastError?._tag === "ConnectorDeclined" ? lastError.declineCode : undefined
      )
    }
    return { outcome: "pending", attempt, paymentId: intent.id }
  })

/** The workflow step, which supplies the id generator the payment needs. */
export const runRenewal = (
  env: Env,
  id: SubscriptionId,
  at: string
): Effect.Effect<RenewalOutcome, DomainError> =>
  renewalAttempt(env, id, decodeTimestamp(at)).pipe(Effect.provide(IdGenerator.layer))

export const endAfterGrace = (
  env: Env,
  id: SubscriptionId,
  at: string
): Effect.Effect<boolean, DomainError> =>
  Effect.gen(function* () {
    const record = yield* readSubscription(env, id)
    const subscription = record.subscription
    if (
      subscription.state !== "past_due" ||
      subscription.graceEndsAt === undefined ||
      !isAtOrAfter(decodeTimestamp(at), subscription.graceEndsAt)
    ) {
      return false
    }
    yield* endSubscription(env, id, at)
    return true
  })
