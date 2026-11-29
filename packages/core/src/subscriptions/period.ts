import { DateTime, Schema } from "effect"
import { Timestamp, renewalRetryDays } from "@zepay/domain"
import type { PriceInterval } from "@zepay/domain"

const decodeTimestamp = Schema.decodeUnknownSync(Timestamp)

interface Parts {
  readonly year: number
  readonly month: number
  readonly day: number
  readonly hour: number
  readonly minute: number
  readonly second: number
  readonly millisecond: number
}

const partsOf = (at: Timestamp): Parts => {
  const date = new Date(DateTime.toEpochMillis(at))
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth(),
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
    millisecond: date.getUTCMilliseconds()
  }
}

const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month + 1, 0)).getUTCDate()

const fromParts = (parts: Parts, year: number, month: number): Timestamp =>
  decodeTimestamp(
    new Date(
      Date.UTC(year, month, Math.min(parts.day, daysInMonth(year, month)), parts.hour, parts.minute, parts.second, parts.millisecond)
    ).toISOString()
  )

/**
 * The end of the `index`th billing period, counted from an anchor instant.
 * The anchor's day is preserved and only clamped when the target month is
 * shorter, so a subscription that starts on 31 January bills on 28 February
 * and then on 31 March instead of drifting to 28 March.
 */
export const periodEndOf = (anchor: Timestamp, index: number, interval: PriceInterval): Timestamp => {
  const parts = partsOf(anchor)
  const months = (interval === "month" ? index : index * 12)
  const total = parts.month + months
  const year = parts.year + Math.floor(total / 12)
  const month = ((total % 12) + 12) % 12
  return fromParts(parts, year, month)
}

export const periodStartOf = (
  anchor: Timestamp,
  index: number,
  interval: PriceInterval
): Timestamp => (index <= 1 ? anchor : periodEndOf(anchor, index - 1, interval))

export const addDays = (at: Timestamp, days: number): Timestamp =>
  decodeTimestamp(new Date(DateTime.toEpochMillis(at) + days * 24 * 60 * 60 * 1000).toISOString())

export const addMilliseconds = (at: Timestamp, milliseconds: number): Timestamp =>
  decodeTimestamp(new Date(DateTime.toEpochMillis(at) + milliseconds).toISOString())

/**
 * The day a declined renewal is retried, counted from the period end. There is
 * no retry after the last configured day, so the caller waits out the rest of
 * the grace period instead.
 */
export const renewalRetryAt = (dueAt: Timestamp, attempt: number): Timestamp | undefined => {
  const days = renewalRetryDays[attempt - 1]
  return days === undefined ? undefined : addDays(dueAt, days)
}

export const isAtOrAfter = (left: Timestamp, right: Timestamp): boolean =>
  DateTime.toEpochMillis(left) >= DateTime.toEpochMillis(right)
