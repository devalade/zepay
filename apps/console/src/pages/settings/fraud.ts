import type { FraudBlocklist, FraudRules } from "@zepay/domain"
import { formatMoney } from "@zepay/domain"
import { count } from "#domain/words.ts"

const list = new Intl.ListFormat("en-GB")

const unchecked = "Not checked"

export const largeWords = ({ amount }: FraudRules): string =>
  !amount.enabled ? unchecked : amount.thresholds.length === 0 ? "No limit yet" : `Above ${list.format(amount.thresholds.map(formatMoney))}`

export const triesWords = ({ velocity }: FraudRules): string =>
  velocity.enabled ? `More than ${velocity.hourlyLimit} an hour or ${velocity.dailyLimit} a day` : unchecked

export const countryWords = ({ country }: FraudRules): string => (country.enabled ? "Checked" : unchecked)

export const blocked = [
  { list: "phones", one: "phone number", label: "Phone numbers" },
  { list: "emails", one: "email", label: "Emails" },
  { list: "ips", one: "IP address", many: "IP addresses", label: "IP addresses" },
  { list: "cardTokens", one: "card", label: "Card tokens" }
] as const satisfies ReadonlyArray<{ readonly list: Exclude<keyof FraudBlocklist, "enabled" | "countries">; readonly one: string; readonly many?: string; readonly label: string }>

export const blockedWords = ({ blocklist }: FraudRules): string => {
  if (!blocklist.enabled) {
    return unchecked
  }
  const parts = [
    ...blocked.flatMap((kind) => (blocklist[kind.list].length === 0 ? [] : [count(blocklist[kind.list].length, kind.one, "many" in kind ? kind.many : undefined)])),
    ...(blocklist.countries.length === 0 ? [] : [count(blocklist.countries.length, "country", "countries")])
  ]
  return parts.length === 0 ? "Nobody" : list.format(parts)
}

/** One entry on each line, without blanks or repeats. */
export const linesOf = (typed: string): ReadonlyArray<string> => [...new Set(typed.split(/[\n,;]/u).flatMap((line) => (line.trim() === "" ? [] : [line.trim()])))]
