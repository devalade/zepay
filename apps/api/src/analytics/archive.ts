import { Effect, Schema } from "effect"
import { PaymentEvent as PaymentEventSchema } from "@zepay/domain"
import { all, statement } from "../db/d1.ts"
import type { EventRow } from "../db/payments.ts"

const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u))
const decodeDay = Schema.decodeUnknownSync(Day)
const decodeEvent = Schema.decodeUnknownSync(PaymentEventSchema)
const encodeEvent = Schema.encodeSync(PaymentEventSchema)

const DAY_MS = 24 * 60 * 60 * 1000

const startOf = (day: string): Date => new Date(`${day}T00:00:00.000Z`)

const nextDay = (day: string): string =>
  new Date(startOf(day).getTime() + DAY_MS).toISOString().slice(0, 10)

const previousDay = (at: Date): string =>
  new Date(at.getTime() - DAY_MS).toISOString().slice(0, 10)

const lineOf = (row: EventRow): string =>
  JSON.stringify({ merchantId: row.merchant_id, event: encodeEvent(decodeEvent(JSON.parse(row.event_json))) })

export interface ArchivedDay {
  readonly key: string
  readonly events: number
  readonly bytes: number
}

/**
 * Writes every event of one UTC day to `events/YYYY-MM-DD.ndjson`, one event
 * per line. The key is the day and the body is derived from D1 on every run, so
 * a re-run replaces the object with the same bytes: the archive converges on
 * what the read model holds instead of appending a second copy.
 */
export const archiveDay = Effect.fn("analytics.archiveDay")(function* (
  db: D1Database,
  bucket: R2Bucket,
  day: string
): Effect.fn.Return<ArchivedDay> {
  const start = `${decodeDay(day)}T00:00:00.000Z`
  const end = `${nextDay(day)}T00:00:00.000Z`
  const rows = yield* all<EventRow>("payment_events.archive", () =>
    statement(
      db,
      `SELECT * FROM payment_events
       WHERE occurred_at >= ? AND occurred_at < ?
       ORDER BY occurred_at ASC, event_id ASC`,
      start,
      end
    ).all<EventRow>()
  )
  const body = rows.map(lineOf).join("\n") + (rows.length === 0 ? "" : "\n")
  const key = `events/${day}.ndjson`
  yield* Effect.promise(() =>
    bucket.put(key, body, { httpMetadata: { contentType: "application/x-ndjson" } })
  )
  return { key, events: rows.length, bytes: new TextEncoder().encode(body).length }
})

/**
 * The cron runs just after midnight UTC, so the day that just ended is the one
 * to archive. A retry later the same day derives the same day and rewrites the
 * same key.
 */
export const archiveScheduledDay = Effect.fn("analytics.archiveScheduledDay")(function* (
  env: Env,
  scheduledTime: number
): Effect.fn.Return<ArchivedDay> {
  return yield* archiveDay(env.DB, env.EVENTS, previousDay(new Date(scheduledTime)))
})
