import { DateTime, Schema } from "effect"
import type { Timestamp } from "@zepay/domain"

const decodeTimestamp = Schema.decodeUnknownSync(Schema.DateTimeUtcFromString)

const hourMs = 60 * 60 * 1000

interface LocalParts {
  readonly year: number
  readonly month: number
  readonly day: number
  readonly hour: number
  readonly minute: number
  readonly second: number
}

/**
 * The merchant's country decides the zone of the plan's 09:00 try. Countries
 * Zepay moves money in have no daylight saving, and a country outside this list
 * falls back to UTC rather than guessing.
 */
const countryZones = new Map<string, string>([
  ["AE", "Asia/Dubai"],
  ["BF", "Africa/Ouagadougou"],
  ["BJ", "Africa/Porto-Novo"],
  ["BR", "America/Sao_Paulo"],
  ["CA", "America/Toronto"],
  ["CI", "Africa/Abidjan"],
  ["CM", "Africa/Douala"],
  ["DE", "Europe/Berlin"],
  ["EG", "Africa/Cairo"],
  ["FR", "Europe/Paris"],
  ["GB", "Europe/London"],
  ["GH", "Africa/Accra"],
  ["IN", "Asia/Kolkata"],
  ["JP", "Asia/Tokyo"],
  ["KE", "Africa/Nairobi"],
  ["MA", "Africa/Casablanca"],
  ["ML", "Africa/Bamako"],
  ["MX", "America/Mexico_City"],
  ["NE", "Africa/Niamey"],
  ["NG", "Africa/Lagos"],
  ["RW", "Africa/Kigali"],
  ["SN", "Africa/Dakar"],
  ["TG", "Africa/Lome"],
  ["UG", "Africa/Kampala"],
  ["US", "America/New_York"],
  ["ZA", "Africa/Johannesburg"],
  ["ZM", "Africa/Lusaka"]
])

export const countryTimeZone = (country: string): string =>
  countryZones.get(country.toUpperCase()) ?? "UTC"

const printer = (zone: string): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  })

const partsOf = (zone: string, millis: number): LocalParts => {
  const parts = printer(zone).formatToParts(new Date(millis))
  const value = (type: string): number => Number(parts.find((part) => part.type === type)?.value ?? "0")
  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
    hour: value("hour"),
    minute: value("minute"),
    second: value("second")
  }
}

const offsetOf = (zone: string, millis: number): number => {
  const parts = partsOf(zone, millis)
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  return asUtc - Math.floor(millis / 1000) * 1000
}

const utcFromLocal = (
  zone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number
): number => {
  const guess = Date.UTC(year, month - 1, day, hour, minute)
  const firstOffset = offsetOf(zone, guess)
  const candidate = guess - firstOffset
  const secondOffset = offsetOf(zone, candidate)
  return candidate - (secondOffset - firstOffset)
}

const stamp = (millis: number): Timestamp => decodeTimestamp(new Date(millis).toISOString())

export const millisOf = (value: Timestamp): number => DateTime.toEpochMillis(value)

export const timestampOf = (millis: number): Timestamp => stamp(millis)

export const nextNine = (zone: string, afterMillis: number): Timestamp => {
  const local = partsOf(zone, afterMillis)
  for (let index = 0; index <= 31; index += 1) {
    const date = new Date(Date.UTC(local.year, local.month - 1, local.day + index))
    const day = date.getUTCDate()
    if (day !== 1 && day !== 15) {
      continue
    }
    const candidate = utcFromLocal(zone, date.getUTCFullYear(), date.getUTCMonth() + 1, day, 9, 0)
    if (candidate >= afterMillis) {
      return stamp(candidate)
    }
  }
  return stamp(afterMillis + hourMs)
}

export const hoursOf = (value: Timestamp, hours: number): Timestamp =>
  stamp(millisOf(value) + hours * hourMs)

export const daysOf = (value: Timestamp, days: number): Timestamp =>
  stamp(millisOf(value) + days * 24 * hourMs)
