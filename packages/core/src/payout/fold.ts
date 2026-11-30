import type { Payout, PayoutEvent } from "@zepay/domain"
import { Option } from "effect"
import { fromCreatedEvent, upsertAttempt } from "./state.ts"
import type { PayoutRecord } from "./state.ts"

type NonCreationEvent = Exclude<PayoutEvent, { readonly _tag: "payout_created" }>

const withPayout = (record: PayoutRecord, payout: Payout): PayoutRecord => ({
  payout,
  lastSequence: record.lastSequence
})

const applyEvent = (record: PayoutRecord, event: NonCreationEvent): PayoutRecord => {
  const base: PayoutRecord = { ...record, lastSequence: event.sequence }
  switch (event._tag) {
    case "payout_attempt_recorded":
      return withPayout(base, {
        ...record.payout,
        attempts: upsertAttempt(record.payout.attempts, event.attempt),
        updatedAt: event.occurredAt
      })
    case "payout_processing":
      return withPayout(base, {
        ...record.payout,
        state: "processing",
        updatedAt: event.occurredAt
      })
    case "payout_succeeded": {
      const settled: Payout = {
        ...record.payout,
        state: "succeeded",
        updatedAt: event.occurredAt
      }
      return withPayout(base, event.fee === undefined ? settled : { ...settled, fee: event.fee })
    }
    case "payout_failed":
      return withPayout(base, {
        ...record.payout,
        state: "failed",
        failureReason: event.failureReason,
        updatedAt: event.occurredAt
      })
    default: {
      const unreachable: never = event
      return unreachable
    }
  }
}

const apply = (
  record: Option.Option<PayoutRecord>,
  event: PayoutEvent
): Option.Option<PayoutRecord> => {
  if (event._tag === "payout_created") {
    return Option.isSome(record) ? record : Option.some(fromCreatedEvent(event))
  }
  return Option.isNone(record) ? record : Option.some(applyEvent(record.value, event))
}

export const foldFrom = (
  initial: Option.Option<PayoutRecord>,
  events: ReadonlyArray<PayoutEvent>
): Option.Option<PayoutRecord> => {
  const ordered = events.toSorted((left, right) => left.sequence - right.sequence)
  const pending = Option.isNone(initial)
    ? ordered
    : ordered.filter((event) => event.sequence > initial.value.lastSequence)
  return pending.reduce<Option.Option<PayoutRecord>>(apply, initial)
}

export const fold = (events: ReadonlyArray<PayoutEvent>): Option.Option<PayoutRecord> =>
  foldFrom(Option.none(), events)
