import { InvalidTransition, ValidationFailed } from "@zepay/domain"
import type { PayoutEvent } from "@zepay/domain"
import { Effect, Option } from "effect"
import type { PayoutCommand, PayoutCommandEnvelope } from "./commands.ts"
import { foldFrom } from "./fold.ts"
import type { PayoutRecord } from "./state.ts"

const ensureState = (
  record: PayoutRecord,
  allowed: ReadonlyArray<PayoutRecord["payout"]["state"]>,
  to: PayoutRecord["payout"]["state"]
): Effect.Effect<PayoutRecord, InvalidTransition> =>
  allowed.includes(record.payout.state)
    ? Effect.succeed(record)
    : Effect.fail(new InvalidTransition({ from: record.payout.state, to }))

const envelope = (command: PayoutCommandEnvelope, sequence: number) => ({
  eventId: command.eventId,
  payoutId: command.payoutId,
  sequence,
  occurredAt: command.occurredAt
})

const sequenceOf = (record: Option.Option<PayoutRecord>): number =>
  Option.match(record, { onNone: () => 0, onSome: (value) => value.lastSequence })

const create = (
  current: Option.Option<PayoutRecord>,
  command: Extract<PayoutCommand, { readonly _tag: "create_payout" }>
): Effect.Effect<ReadonlyArray<PayoutEvent>, InvalidTransition | ValidationFailed> => {
  if (Option.isSome(current)) {
    return Effect.fail(new InvalidTransition({ from: current.value.payout.state, to: "pending" }))
  }
  if (command.amount.amount <= 0n) {
    return Effect.fail(
      new ValidationFailed({ issues: [{ path: ["amount"], message: "amount must be positive" }] })
    )
  }
  const base = {
    _tag: "payout_created" as const,
    ...envelope(command, 1),
    merchantId: command.merchantId,
    amount: command.amount,
    recipient: command.recipient
  }
  return Effect.succeed([command.reason === undefined ? base : { ...base, reason: command.reason }])
}

const attemptEvent = (
  command: Extract<PayoutCommand, { readonly _tag: "record_payout_attempt" }>,
  sequence: number
): PayoutEvent => ({
  _tag: "payout_attempt_recorded",
  ...envelope(command, sequence),
  attempt: command.attempt
})

/**
 * Recording an accepted attempt moves the payout to processing in the same
 * command, so a crash between the two cannot leave an accepted payout looking
 * un-sent. A rejected attempt leaves the payout pending for the next account.
 */
const recordAttempt = (
  current: Option.Option<PayoutRecord>,
  command: Extract<PayoutCommand, { readonly _tag: "record_payout_attempt" }>
): Effect.Effect<ReadonlyArray<PayoutEvent>, InvalidTransition> =>
  Effect.gen(function* () {
    if (Option.isNone(current)) {
      return yield* Effect.fail(new InvalidTransition({ from: "missing", to: "pending" }))
    }
    const record = yield* ensureState(current.value, ["pending", "processing"], "processing")
    const first = sequenceOf(current) + 1
    const recorded = attemptEvent(command, first)
    const accepted = command.attempt.result === "accepted" || command.attempt.result === "succeeded"
    if (!accepted || record.payout.state === "processing") {
      return [recorded]
    }
    return [
      recorded,
      { _tag: "payout_processing", ...envelope(command, first + 1) }
    ]
  })

const settleSucceeded = (
  current: Option.Option<PayoutRecord>,
  command: Extract<PayoutCommand, { readonly _tag: "settle_payout_succeeded" }>
): Effect.Effect<ReadonlyArray<PayoutEvent>, InvalidTransition> =>
  Effect.gen(function* () {
    if (Option.isNone(current)) {
      return yield* Effect.fail(new InvalidTransition({ from: "missing", to: "succeeded" }))
    }
    const record = yield* ensureState(current.value, ["processing"], "succeeded")
    const event = {
      _tag: "payout_succeeded" as const,
      ...envelope(command, record.lastSequence + 1)
    }
    return [command.fee === undefined ? event : { ...event, fee: command.fee }]
  })

const settleFailed = (
  current: Option.Option<PayoutRecord>,
  command: Extract<PayoutCommand, { readonly _tag: "settle_payout_failed" }>
): Effect.Effect<ReadonlyArray<PayoutEvent>, InvalidTransition> =>
  Effect.gen(function* () {
    if (Option.isNone(current)) {
      return yield* Effect.fail(new InvalidTransition({ from: "missing", to: "failed" }))
    }
    const record = yield* ensureState(current.value, ["pending", "processing"], "failed")
    const event = {
      _tag: "payout_failed" as const,
      ...envelope(command, record.lastSequence + 1),
      failureReason: command.failureReason
    }
    return [command.error === undefined ? event : { ...event, error: command.error }]
  })

/**
 * The pure state machine for one payout. It returns the events to append; the
 * caller folds them to read the new payout, exactly like the payment machine.
 */
export const transition = (
  current: Option.Option<PayoutRecord>,
  command: PayoutCommand
): Effect.Effect<[PayoutRecord, ReadonlyArray<PayoutEvent>], InvalidTransition | ValidationFailed> =>
  Effect.gen(function* () {
    const events = yield* ((): Effect.Effect<
      ReadonlyArray<PayoutEvent>,
      InvalidTransition | ValidationFailed
    > => {
      switch (command._tag) {
        case "create_payout":
          return create(current, command)
        case "record_payout_attempt":
          return recordAttempt(current, command)
        case "settle_payout_succeeded":
          return settleSucceeded(current, command)
        case "settle_payout_failed":
          return settleFailed(current, command)
        default: {
          const unreachable: never = command
          return unreachable
        }
      }
    })()
    const after = foldFrom(current, events)
    if (Option.isNone(after)) {
      return yield* Effect.die(new Error("a payout transition produced no state"))
    }
    return [after.value, events]
  })
