import { Clock, DateTime, Effect } from "effect"
import type { DomainError, RenewalReminderKind, SubscriptionRecord } from "@zepay/domain"
import {
  dueCancelingRows,
  dueCardRenewalRows,
  dueGraceExpiryRows,
  dueReminderRows
} from "../db/subscriptions.ts"
import type { SubscriptionRow } from "../db/subscriptions.ts"
import { sendRenewalReminder } from "./mail.ts"
import { endAfterGrace } from "./renewal.ts"
import { endSubscription, missSubscription, readSubscription } from "./service.ts"
import { decodeSubscriptionId } from "./links.ts"

const limit = 100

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
 * The five-minute sweep: start one renewal workflow per due card subscription,
 * send the two renewal links a non-card shopper gets, and end whatever has
 * waited out its grace period.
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
