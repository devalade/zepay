import { DateTime } from "effect"

const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" })
const dayWithYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" })
const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" })

const midnight = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()

const daysApart = (date: Date, now: Date): number => Math.round((midnight(now) - midnight(date)) / 86_400_000)

const relative: ReadonlySet<string> = new Set(["Today", "Yesterday", "Tomorrow"])

/** The day as a merchant would say it: Today, Yesterday, Thu 24 Dec, 3 Mar 2025. */
export const dayOf = (moment: DateTime.Utc, now = new Date()): string => {
  const date = DateTime.toDateUtc(moment)
  const apart = daysApart(date, now)
  if (apart === 0) {
    return "Today"
  }
  if (apart === 1) {
    return "Yesterday"
  }
  if (apart === -1) {
    return "Tomorrow"
  }
  return Math.abs(apart) < 200 ? day.format(date).replace(",", "") : dayWithYear.format(date)
}

/** The same day inside a sentence: today, yesterday, Thu 24 Dec. */
export const dayWithin = (moment: DateTime.Utc, now = new Date()): string => {
  const said = dayOf(moment, now)
  return relative.has(said) ? said.toLowerCase() : said
}

export const timeOf = (moment: DateTime.Utc): string => time.format(DateTime.toDateUtc(moment))

export const whenOf = (moment: DateTime.Utc, now = new Date()): string => `${dayOf(moment, now)}, ${timeOf(moment)}`

/** A calendar day such as `2026-12-26`, said the way a merchant would. */
export const dayNamed = (key: string, now = new Date()): string => dayOf(DateTime.makeUnsafe(new Date(`${key}T12:00:00`)), now)

export const dayNamedWithin = (key: string, now = new Date()): string => dayWithin(DateTime.makeUnsafe(new Date(`${key}T12:00:00`)), now)

/** The first moment of the current month, where the merchant is. */
export const monthStart = (now = new Date()): Date => new Date(now.getFullYear(), now.getMonth(), 1)

/** A calendar day as `2026-12-26`, where the merchant is. */
export const dayKey = (date: Date): string =>
  [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-")
