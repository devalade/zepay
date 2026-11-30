import type { DeclineCode, Timestamp } from "@zepay/domain"
import { declineKind, prefersDifferentAccount } from "./kind.ts"
import { countryTimeZone, daysOf, hoursOf, millisOf, nextNine } from "./time.ts"

/** Rule 26 of CONTEXT.md: at most four tries, and none past the fourteenth day. */
export const recoveryMaxTries = 4

export const recoveryWindowDays = 14

export type RecoveryStopReason = "hard_decline" | "exhausted" | "window_passed"

export type RecoveryDecision =
  | { readonly _tag: "stop"; readonly reason: RecoveryStopReason }
  | {
      readonly _tag: "retry"
      readonly at: Timestamp
      readonly differentAccount: boolean
    }

export interface RecoveryPlanInput {
  /** The decline that just happened. */
  readonly code: DeclineCode
  /** Every try completed so far, including the first decline. */
  readonly tries: ReadonlyArray<Timestamp>
  /** The first decline of this recovery. */
  readonly startedAt: Timestamp
  readonly declinedAt: Timestamp
  /** The merchant's country, which sets the zone of a 09:00 try. */
  readonly country: string
}

const stop = (reason: RecoveryStopReason): RecoveryDecision => ({ _tag: "stop", reason })

const retry = (at: Timestamp, differentAccount: boolean): RecoveryDecision => ({
  _tag: "retry",
  at,
  differentAccount
})

/**
 * The next try of the plan, or the reason it stops. The schedule is anchored to
 * the first decline, so a late wake-up does not shift every later try:
 *
 * - insufficient funds: +1 day, +3 days, then the next 1st or 15th at 09:00 in
 *   the merchant's country;
 * - processing error or generic decline: +1 hour, then +1 day, on another
 *   provider account when one is eligible;
 * - any hard decline stops the plan at once.
 */
export const nextRecovery = (input: RecoveryPlanInput): RecoveryDecision => {
  if (declineKind(input.code) === "hard") {
    return stop("hard_decline")
  }
  if (input.tries.length >= recoveryMaxTries) {
    return stop("exhausted")
  }
  const startedAt = millisOf(input.startedAt)
  const index = Math.max(0, input.tries.length - 1)
  const choose = (candidate: Timestamp | undefined, differentAccount: boolean): RecoveryDecision => {
    if (candidate === undefined) {
      return stop("exhausted")
    }
    if (millisOf(candidate) - startedAt > recoveryWindowDays * 24 * 60 * 60 * 1000) {
      return stop("window_passed")
    }
    return retry(candidate, differentAccount)
  }

  switch (input.code) {
    case "insufficient_funds":
    case "limit_exceeded":
    case "do_not_honor": {
      const dayOffsets = [1, 3] as const
      const days = dayOffsets[index]
      if (days !== undefined) {
        return choose(daysOf(input.startedAt, days), false)
      }
      if (index === 2) {
        const after = millisOf(daysOf(input.startedAt, 3))
        const declined = millisOf(input.declinedAt)
        return choose(nextNine(countryTimeZone(input.country), Math.max(after, declined)), false)
      }
      return stop("exhausted")
    }
    case "processing_error":
    case "generic_decline": {
      const candidate = index === 0 ? hoursOf(input.startedAt, 1) : index === 1 ? daysOf(input.startedAt, 1) : undefined
      return choose(candidate, prefersDifferentAccount(input.code))
    }
    case "lost_or_stolen":
    case "fraud_suspected":
    case "expired_card":
    case "incorrect_cvc":
    case "card_not_supported":
    case "currency_not_supported":
    case "authentication_required":
      return stop("hard_decline")
    default: {
      const unreachable: never = input.code
      return unreachable
    }
  }
}
