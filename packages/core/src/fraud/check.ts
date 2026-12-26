import { fromMinor } from "@zepay/domain"
import { knownCountry } from "../routing/country.ts"
import { isTrusted, noFraudPast, pastReasons } from "./past.ts"
import type { FraudPast } from "./past.ts"
import type {
  FraudAssessment,
  FraudBlocklist,
  FraudCheckInput,
  FraudDecision,
  FraudDimension,
  FraudHistory,
  FraudRules
} from "@zepay/domain"

const amountPoints = 60
const velocityHourPoints = 35
const velocityDayPoints = 25
const velocityCap = 80
const cardCountryPoints = 60
// Many people pay from abroad with their number from home, so this adds to
// other signs and never holds a payment alone.
const phoneCountryPoints = 30
const countryCap = 80
const blocklistPoints = 100

const normalEmail = (value: string): string => value.trim().toLowerCase()

const normalPhone = (value: string): string => value.replaceAll(/[^\d]/gu, "")

const normalText = (value: string): string => value.trim().toLowerCase()

const normalCountry = (value: string): string => value.trim().toUpperCase()

const decisionFor = (score: number, rules: FraudRules): FraudDecision => {
  if (score >= rules.blockAt) {
    return "block"
  }
  return score >= rules.reviewAt ? "review" : "allow"
}

const blocklistReasons = (
  input: FraudCheckInput,
  blocklist: FraudBlocklist,
  past: FraudPast
): ReadonlyArray<string> => {
  if (!blocklist.enabled) {
    return []
  }
  const reasons: Array<string> = []
  const cardTokens = new Set(
    [...(input.cardToken === undefined ? [] : [input.cardToken]), ...past.cardTokens].map(normalText)
  )
  if (blocklist.cardTokens.some((value) => cardTokens.has(normalText(value)))) {
    reasons.push("The card is on the blocklist.")
  }
  const phone = input.phoneNumber === undefined ? undefined : normalPhone(input.phoneNumber)
  if (phone !== undefined && blocklist.phones.some((value) => normalPhone(value) === phone)) {
    reasons.push("The phone number is on the blocklist.")
  }
  const email = input.email === undefined ? undefined : normalEmail(input.email)
  if (email !== undefined && blocklist.emails.some((value) => normalEmail(value) === email)) {
    reasons.push("The email is on the blocklist.")
  }
  const ip = input.ip === undefined ? undefined : normalText(input.ip)
  if (ip !== undefined && blocklist.ips.some((value) => normalText(value) === ip)) {
    reasons.push("The IP address is on the blocklist.")
  }
  const country = input.shopperCountry === undefined ? undefined : normalCountry(input.shopperCountry)
  if (
    country !== undefined &&
    blocklist.countries.some((value) => normalCountry(value) === country)
  ) {
    reasons.push(`The shopper country ${country} is on the blocklist.`)
  }
  return reasons
}

const amountReason = (input: FraudCheckInput, rules: FraudRules): string | undefined => {
  if (!rules.amount.enabled) {
    return undefined
  }
  const threshold = rules.amount.thresholds.find(
    (entry) => entry.currency === input.amount.currency
  )
  if (threshold === undefined || input.amount.amount <= threshold.amount) {
    return undefined
  }
  return `The amount ${fromMinor(input.amount.amount, input.amount.currency)} ${input.amount.currency} is above the ${fromMinor(threshold.amount, input.amount.currency)} ${input.amount.currency} threshold.`
}

interface DimensionValue {
  readonly dimension: FraudDimension
  readonly value: string
  readonly label: string
}

const dimensionsOf = (input: FraudCheckInput): ReadonlyArray<DimensionValue> => {
  const values: Array<DimensionValue> = []
  if (input.cardToken !== undefined) {
    values.push({ dimension: "card_token", value: normalText(input.cardToken), label: "Card token" })
  }
  if (input.phoneNumber !== undefined) {
    values.push({ dimension: "phone", value: normalPhone(input.phoneNumber), label: "Phone number" })
  }
  if (input.email !== undefined) {
    values.push({ dimension: "email", value: normalEmail(input.email), label: "Email" })
  }
  return values
}

export const fraudVelocityKeys = (
  input: FraudCheckInput
): ReadonlyArray<{ readonly dimension: DimensionValue["dimension"]; readonly value: string }> =>
  dimensionsOf(input).map(({ dimension, value }) => ({ dimension, value }))

const velocityOf = (input: FraudCheckInput, rules: FraudRules, history: FraudHistory) => {
  if (!rules.velocity.enabled) {
    return { points: 0, reasons: [] }
  }
  let points = 0
  const reasons: Array<string> = []
  for (const entry of dimensionsOf(input)) {
    const count = history.find(
      (row) => row.dimension === entry.dimension && row.value === entry.value
    )
    if (count === undefined) {
      continue
    }
    if (count.hour >= rules.velocity.hourlyLimit) {
      points += velocityHourPoints
      reasons.push(
        `${entry.label} used ${count.hour + 1} times in the last hour, above the limit of ${rules.velocity.hourlyLimit}.`
      )
    }
    if (count.day >= rules.velocity.dailyLimit) {
      points += velocityDayPoints
      reasons.push(
        `${entry.label} used ${count.day + 1} times in the last day, above the limit of ${rules.velocity.dailyLimit}.`
      )
    }
  }
  return { points: Math.min(points, velocityCap), reasons }
}

const countriesOf = (input: FraudCheckInput, rules: FraudRules) => {
  const shopper = knownCountry(input.shopperCountry)
  if (!rules.country.enabled || shopper === undefined) {
    return { points: 0, reasons: [] }
  }
  let points = 0
  const reasons: Array<string> = []
  const card = knownCountry(input.cardCountry)
  if (card !== undefined && card !== shopper) {
    points += cardCountryPoints
    reasons.push(`The shopper country ${shopper} differs from the card country ${card}.`)
  }
  const phone = knownCountry(input.phoneCountry)
  if (phone !== undefined && phone !== shopper) {
    points += phoneCountryPoints
    reasons.push(`The shopper country ${shopper} differs from the phone country ${phone}.`)
  }
  return { points: Math.min(points, countryCap), reasons }
}

/**
 * The built-in rules, scored 0 to 100. Blocklist matches go straight to the
 * top; every other rule adds points, and the merchant's two thresholds turn
 * the score into allow, review or block.
 */
export const fraudCheck = (
  input: FraudCheckInput,
  rules: FraudRules,
  history: FraudHistory,
  past: FraudPast = noFraudPast
): FraudAssessment => {
  const blocked = blocklistReasons(input, rules.blocklist, past)
  if (blocked.length > 0) {
    return { score: blocklistPoints, decision: "block", reasons: blocked }
  }

  let score = 0
  const reasons: Array<string> = []

  const trusted = isTrusted(input, past)
  const amount = trusted ? undefined : amountReason(input, rules)
  if (amount !== undefined) {
    score += amountPoints
    reasons.push(amount)
  }

  const velocity = velocityOf(input, rules, history)
  score += velocity.points
  reasons.push(...velocity.reasons)

  const earlier = pastReasons(past)
  score += earlier.points
  reasons.push(...earlier.reasons)

  const countries = trusted ? { points: 0, reasons: [] } : countriesOf(input, rules)
  score += countries.points
  reasons.push(...countries.reasons)

  const capped = Math.min(score, 100)
  return { score: capped, decision: decisionFor(capped, rules), reasons }
}

/**
 * The fraud provider may only raise the score. A provider that answers lower
 * than the built-in rules changes nothing, and the reasons of both are kept so
 * the merchant sees every signal that fired.
 */
export const combineFraudScores = (
  builtIn: FraudAssessment,
  provider: { readonly score: number; readonly reasons: ReadonlyArray<string> } | undefined,
  rules: FraudRules
): FraudAssessment => {
  const score = Math.min(Math.max(builtIn.score, provider?.score ?? 0), 100)
  const reasons = [...new Set([...builtIn.reasons, ...(provider?.reasons ?? [])])]
  return { score, decision: decisionFor(score, rules), reasons }
}
