import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Timestamp } from "@zepay/domain"
import type { PriceInterval } from "@zepay/domain"
import {
  addDays,
  isAtOrAfter,
  periodEndOf,
  periodStartOf,
  renewalRetryAt
} from "../../src/subscriptions/period.ts"

const at = (iso: string): Timestamp => Schema.decodeSync(Timestamp)(iso)

const iso = (value: Timestamp): string => Schema.encodeSync(Timestamp)(value)

const daysIn = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate()

const dayOf = (value: Timestamp): number => Number(iso(value).slice(8, 10))

describe("billing periods stay on the calendar", () => {
  it("keeps the anchor day in every month that has it", () => {
    for (let month = 1; month <= 12; month += 1) {
      const anchor = at(`2026-${String(month).padStart(2, "0")}-15T10:30:00.000Z`)
      const end = periodEndOf(anchor, 1, "month")
      const target = month === 12 ? { year: 2027, month: 1 } : { year: 2026, month: month + 1 }
      expect(iso(end)).toBe(
        `${target.year}-${String(target.month).padStart(2, "0")}-15T10:30:00.000Z`
      )
    }
  })

  it("clamps a month-end start to the shorter month, then recovers the anchor day", () => {
    const anchor = at("2024-01-31T09:00:00.000Z")
    expect(iso(periodEndOf(anchor, 1, "month"))).toBe("2024-02-29T09:00:00.000Z")
    expect(iso(periodEndOf(anchor, 2, "month"))).toBe("2024-03-31T09:00:00.000Z")
    expect(iso(periodEndOf(anchor, 3, "month"))).toBe("2024-04-30T09:00:00.000Z")
    expect(iso(periodEndOf(anchor, 4, "month"))).toBe("2024-05-31T09:00:00.000Z")
  })

  it("keeps a leap-day yearly subscription on 29 February in leap years", () => {
    const anchor = at("2024-02-29T00:00:00.000Z")
    expect(iso(periodEndOf(anchor, 1, "year"))).toBe("2025-02-28T00:00:00.000Z")
    expect(iso(periodEndOf(anchor, 2, "year"))).toBe("2026-02-28T00:00:00.000Z")
    expect(iso(periodEndOf(anchor, 4, "year"))).toBe("2028-02-29T00:00:00.000Z")
  })

  it("clamps every day of every month to the target month's last day", () => {
    for (let year = 2024; year <= 2028; year += 1) {
      for (let month = 1; month <= 12; month += 1) {
        for (let day = 1; day <= 31; day += 1) {
          if (day > daysIn(year, month)) {
            continue
          }
          const anchor = at(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T12:00:00.000Z`)
          const end = periodEndOf(anchor, 1, "month")
          const total = month // 1-based next month's zero-based index is `month`
          const targetYear = year + Math.floor(total / 12)
          const targetMonth = total % 12
          expect(dayOf(end)).toBe(Math.min(day, daysIn(targetYear, targetMonth + 1)))
          expect(isAtOrAfter(end, anchor)).toBe(true)
        }
      }
    }
  })

  it("never moves a period backwards and matches the previous period's end", () => {
    const anchor = at("2023-11-30T18:45:12.345Z")
    for (const interval of ["month", "year"] as const satisfies ReadonlyArray<PriceInterval>) {
      for (let index = 1; index <= 30; index += 1) {
        const start = periodStartOf(anchor, index, interval)
        const end = periodEndOf(anchor, index, interval)
        expect(isAtOrAfter(end, start)).toBe(true)
        expect(iso(start)).toBe(iso(periodStartOf(anchor, index, interval)))
        if (index > 1) {
          expect(start).toEqual(periodEndOf(anchor, index - 1, interval))
        }
      }
    }
  })

  it("places the grace retries on day 1, 3 and 5 and no later", () => {
    const due = at("2026-05-10T08:00:00.000Z")
    expect(iso(renewalRetryAt(due, 1) ?? due)).toBe("2026-05-11T08:00:00.000Z")
    expect(iso(renewalRetryAt(due, 2) ?? due)).toBe("2026-05-13T08:00:00.000Z")
    expect(iso(renewalRetryAt(due, 3) ?? due)).toBe("2026-05-15T08:00:00.000Z")
    expect(renewalRetryAt(due, 4)).toBeUndefined()
    expect(iso(addDays(due, 7))).toBe("2026-05-17T08:00:00.000Z")
  })
})
