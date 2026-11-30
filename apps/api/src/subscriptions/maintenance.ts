import { Clock, DateTime, Effect } from "effect"
import type { DomainError, RenewalReminderKind, SubscriptionRecord } from "@zepay/domain"
import { nextRecovery } from "@zepay/core"
import {
  dueCancelingRows,
  dueCardRenewalRows,
  dueGraceExpiryRows,
  dueNonCardRecoveryRows,
  dueReminderRows
} from "../db/subscriptions.ts"
import type { SubscriptionRow } from "../db/subscriptions.ts"
import { findMerchant } from "../db/merchants.ts"
import { sendRenewalReminder } from "./mail.ts"
import { endAfterGrace } from "./renewal.ts"
import { endSubscription, missSubscription, readSubscription } from "./service.ts"
import { decodeSubscriptionId } from "./links.ts"

const limit = 100

const recoveryKinds = ["recovery_1", "recovery_2", "recovery_3"] as const

const recoveryKindAt = (index: number): RenewalReminderKind | undefined =>
  recoveryKinds[index]

export interface MaintenanceOutcome {
  readonly renewalsStarted: number
  readonly remindersSent: number
  readonly ended: number
}

const atOf = (millis: number): string => DateTime.formatIso(DateTime.makeUnsafe(millis))

const startRenewal = (env: Env, row: SubscriptionRow): Effect.Effect<boolean> =>
  Effect.tryPromise({
    try: async () => {
      await env.FLOWS.create({
        id: `sub-renew-${row.id}-${row.period_index}`,
        params: {
          kind: "subscription_renewal",
          subscriptionId: decodeSubscriptionId(row.id),
          dueAt: row.current_period_end
        }
      })
      return true
    },
    catch: (error) => error
  }).pipe(
    Effect.catch((error) =>
      Effect.map(
        Effect.logWarning(`renewal for ${row.id} was already started or failed: ${String(error)}`),
        () => false
      )
    )
  )

const recordOf = (env: Env, row: SubscriptionRow) => readSubscription(env, decodeSubscriptionId(row.id))

/**
 * A refused send leaves the reminder unmarked, so the next sweep tries again
 * instead of dropping the link for that period.
 */
const sendReminder = (
  env: Env,
  record: SubscriptionRecord,
  kind: RenewalReminderKind,
  at: string
): Effect.Effect<boolean, DomainError> =>
  sendRenewalReminder(env, record, kind, at).pipe(
    Effect.as(true),
    Effect.catchTag("EmailUnavailable", () =>
      Effect.as(
        Effect.logWarning(`reminder for ${record.subscription.id} was not sent, retrying next sweep`),
        false
      )
    )
  )

/**
 * The recovery link that is due now, if any. A non-card renewal cannot be
 * charged, so its recovery is the plan's calendar of links: one day, three
 * days, then the next 1st or 15th at 09:00 in the merchant's zone, inside the
 * same grace period as the payment itself.
 */
const recoveryLinkDue = (
  record: SubscriptionRecord,
  nowMillis: number,
  country: string
): RenewalReminderKind | undefined => {
  const subscription = record.subscription
  const sent = record.reminders
    .filter((reminder) => reminder.periodIndex === subscription.periodIndex)
    .filter((reminder) => reminder.kind.startsWith("recovery_"))
    .toSorted((left, right) => left.sentAt.epochMilliseconds - right.sentAt.epochMilliseconds)
  if (sent.length >= recoveryKinds.length) {
    return undefined
  }
  const decision = nextRecovery({
    code: "insufficient_funds",
    tries: [subscription.currentPeriodEnd, ...sent.map((reminder) => reminder.sentAt)],
    startedAt: subscription.currentPeriodEnd,
    declinedAt: DateTime.makeUnsafe(nowMillis),
    country
  })
  if (decision._tag === "stop" || decision.at.epochMilliseconds > nowMillis) {
    return undefined
  }
  const graceEndsAt = subscription.graceEndsAt?.epochMilliseconds
  if (graceEndsAt !== undefined && decision.at.epochMilliseconds >= graceEndsAt) {
    return undefined
  }
  return recoveryKindAt(sent.length)
}

/**
 * The five-minute sweep: start one renewal workflow per due card subscription,
 * send the renewal links a non-card shopper gets, and end whatever has waited
 * out its grace period.
 */
export const runSubscriptionMaintenance = (
  env: Env,
  atMillis: number
): Effect.Effect<MaintenanceOutcome, DomainError> =>
  Effect.gen(function* () {
    const at = atOf(atMillis)
    const now = yield* Clock.currentTimeMillis

    let renewalsStarted = 0
    for (const row of yield* dueCardRenewalRows(env.DB, at, limit)) {
      if (yield* startRenewal(env, row)) {
        renewalsStarted += 1
      }
    }

    let remindersSent = 0
    for (const row of yield* dueReminderRows(env.DB, at, atOf(now + 3 * 24 * 60 * 60 * 1000), "before_due", limit)) {
      const record = yield* recordOf(env, row)
      if (yield* sendReminder(env, record, "before_due", at)) {
        remindersSent += 1
      }
    }
    for (const row of yield* dueReminderRows(env.DB, at, at, "due", limit)) {
      const record = yield* recordOf(env, row)
      if (!(yield* sendReminder(env, record, "due", at))) {
        continue
      }
      if (record.subscription.state === "active") {
        yield* missSubscription(env, record.subscription.id, {
          attempt: 0,
          state: "awaiting_payment",
          at
        })
      }
      remindersSent += 1
    }

    for (const row of yield* dueNonCardRecoveryRows(env.DB, at, limit)) {
      const record = yield* recordOf(env, row)
      const merchant = yield* findMerchant(env.DB, record.subscription.merchantId)
      const kind = recoveryLinkDue(record, atMillis, merchant?.country ?? "NG")
      if (kind === undefined) {
        continue
      }
      if (yield* sendReminder(env, record, kind, at)) {
        remindersSent += 1
      }
    }

    let ended = 0
    for (const row of yield* dueGraceExpiryRows(env.DB, at, limit)) {
      if (yield* endAfterGrace(env, decodeSubscriptionId(row.id), at)) {
        ended += 1
      }
    }
    for (const row of yield* dueCancelingRows(env.DB, at, limit)) {
      yield* endSubscription(env, decodeSubscriptionId(row.id), at)
      ended += 1
    }

    return { renewalsStarted, remindersSent, ended }
  })
