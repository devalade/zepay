import { env } from "cloudflare:workers"
import { Effect, Schema } from "effect"
import { beforeEach, describe, expect, it } from "vitest"
import { PaymentEvent } from "@zepay/domain"
import { archiveDay, archiveScheduledDay } from "../../src/analytics/archive.ts"
import { addSimulator, cardPayment, merchantId, post, resetData, seed } from "../fixtures.ts"

const DAY_MS = 24 * 60 * 60 * 1000

const utcDay = (at: number): string => new Date(at).toISOString().slice(0, 10)

const ArchivedLine = Schema.Struct({ merchantId: Schema.String, event: PaymentEvent })
const decodeLine = Schema.decodeUnknownSync(Schema.fromJsonString(ArchivedLine))

const textOf = async (key: string): Promise<string> => (await env.EVENTS.get(key))?.text() ?? ""

const storedTags = async (): Promise<ReadonlyArray<string>> => {
  const rows = await env.DB.prepare(
    "SELECT tag FROM payment_events ORDER BY occurred_at ASC, event_id ASC"
  ).all<{ tag: string }>()
  return rows.results.map((row) => row.tag)
}

const linesOf = (text: string) =>
  text
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => decodeLine(line))

describe("event archive", () => {
  beforeEach(async () => {
    await resetData()
    await seed()
    await addSimulator()
    expect((await post("/v1/payments", cardPayment("5000"))).status).toBe(201)
  })

  it("writes one NDJSON line per event of the day", async () => {
    const day = utcDay(Date.now())
    const result = await Effect.runPromise(archiveDay(env.DB, env.EVENTS, day))
    expect(result.key).toBe(`events/${day}.ndjson`)
    expect(await env.EVENTS.head(result.key)).not.toBeNull()

    const lines = linesOf(await textOf(result.key))
    expect(lines).toHaveLength(result.events)
    expect(lines.map((line) => line.event._tag)).toEqual(await storedTags())
    expect(lines.every((line) => line.merchantId === merchantId)).toBe(true)
    expect(new Set(lines.map((line) => line.event.eventId)).size).toBe(lines.length)
  })

  it("re-running the same day replaces the object instead of duplicating events", async () => {
    const day = utcDay(Date.now())
    const first = await Effect.runPromise(archiveDay(env.DB, env.EVENTS, day))
    const before = await textOf(first.key)

    const second = await Effect.runPromise(archiveDay(env.DB, env.EVENTS, day))
    const after = await textOf(second.key)

    expect(second.events).toBe(first.events)
    expect(after).toBe(before)
    const lines = linesOf(after)
    expect(new Set(lines.map((line) => line.event.eventId)).size).toBe(lines.length)

    const listed = await env.EVENTS.list({ prefix: "events/" })
    expect(listed.objects.map((object) => object.key)).toEqual([first.key])
  })

  it("keeps a day with no events as an empty archive", async () => {
    const result = await Effect.runPromise(archiveDay(env.DB, env.EVENTS, "2020-01-01"))
    expect(result.events).toBe(0)
    expect(await env.EVENTS.head(result.key)).not.toBeNull()
    expect(await textOf(result.key)).toBe("")
  })

  it("archives the day that ended before the scheduled time", async () => {
    const result = await Effect.runPromise(archiveScheduledDay(env, Date.now() + DAY_MS))
    expect(result.key).toBe(`events/${utcDay(Date.now())}.ndjson`)
    expect(result.events).toBeGreaterThan(0)
  })
})
