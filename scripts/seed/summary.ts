import { currencyExponents, seedCurrencies } from "./plan.ts"
import type { FollowupStep, PaymentPlan, SeedCurrency } from "./plan.ts"

export type Observed =
  | { readonly _tag: "state"; readonly state: string; readonly accounts: ReadonlyArray<string> }
  | { readonly _tag: "error"; readonly code: string }
  | { readonly _tag: "transport"; readonly detail: string }

export interface Observation {
  readonly plan: PaymentPlan
  readonly observed: Observed
}

export interface FollowupResult {
  readonly step: FollowupStep
  readonly ok: boolean
  readonly detail: string
}

export type CountEntry = readonly [string, number]

export interface FollowupCounts {
  readonly advanced: number
  readonly captured: number
  readonly refunded: number
  readonly canceled: number
  readonly failed: number
}

export interface VolumeEntry {
  readonly currency: SeedCurrency
  readonly amount: bigint
}

export interface SeedSummary {
  readonly payments: number
  readonly attempts: number
  /** Payments the engine refused to route because every eligible account's breaker was open. */
  readonly refused: number
  readonly states: ReadonlyArray<CountEntry>
  readonly currencies: ReadonlyArray<CountEntry>
  readonly accounts: ReadonlyArray<CountEntry>
  readonly errors: ReadonlyArray<CountEntry>
  readonly volume: ReadonlyArray<VolumeEntry>
  readonly followups: FollowupCounts
  readonly mismatches: ReadonlyArray<string>
}

const authorizedStates: ReadonlySet<string> = new Set(["succeeded", "requires_capture", "partially_captured"])

const increment = (counts: Map<string, number>, key: string): void => {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}

const entriesOf = (counts: Map<string, number>): ReadonlyArray<CountEntry> =>
  [...counts.entries()].toSorted((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))

export const describeObserved = (observed: Observed): string => {
  switch (observed._tag) {
    case "state":
      return `state ${observed.state}`
    case "error":
      return `error ${observed.code}`
    case "transport":
      return `transport failure (${observed.detail})`
    default: {
      const unreachable: never = observed
      return unreachable
    }
  }
}

/**
 * With the seed's fixed account set, a payment that has an enabled account for
 * its method, currency and capture mode can only fail this way because every
 * eligible breaker is open: either the router refuses to plan, or availability
 * failures exhaust the cascade before the intended account answers. A retry
 * started inside the cooldown is measured as a refusal instead of a
 * disagreement with the simulator.
 */
const breakerRefusal = (plan: PaymentPlan, observed: Observed): boolean => {
  if (observed._tag !== "error") {
    return false
  }
  if (observed.code === "no_eligible_connector") {
    return true
  }
  return observed.code === "all_connectors_failed" && plan.expected._tag === "error" &&
    plan.expected.code === "payment_declined"
}

const mismatchOf = (plan: PaymentPlan, observed: Observed): string | undefined => {
  if (breakerRefusal(plan, observed)) {
    return undefined
  }
  const expected = plan.expected
  switch (expected._tag) {
    case "state":
      if (observed._tag === "state" && observed.state === expected.state) {
        return undefined
      }
      return `payment ${plan.index} (${plan.scenario}) expected ${expected.state}, saw ${describeObserved(observed)}`
    case "error":
      if (observed._tag === "error" && observed.code === expected.code) {
        return undefined
      }
      return `payment ${plan.index} (${plan.scenario}) expected ${expected.code}, saw ${describeObserved(observed)}`
    default: {
      const unreachable: never = expected
      return unreachable
    }
  }
}

const volumeOf = (observations: ReadonlyArray<Observation>): ReadonlyArray<VolumeEntry> => {
  const totals = new Map<string, bigint>()
  for (const observation of observations) {
    if (observation.observed._tag !== "state" || !authorizedStates.has(observation.observed.state)) {
      continue
    }
    const currency = observation.plan.amount.currency
    totals.set(currency, (totals.get(currency) ?? 0n) + BigInt(observation.plan.amount.amount))
  }
  return seedCurrencies
    .filter((currency) => totals.has(currency))
    .map((currency) => ({ currency, amount: totals.get(currency) ?? 0n }))
}

export const summarize = (
  observations: ReadonlyArray<Observation>,
  followups: ReadonlyArray<FollowupResult>
): SeedSummary => {
  const states = new Map<string, number>()
  const currencies = new Map<string, number>()
  const accounts = new Map<string, number>()
  const errors = new Map<string, number>()
  const counts = { advanced: 0, captured: 0, refunded: 0, canceled: 0, failed: 0 }
  const mismatches: Array<string> = []
  let attempts = 0
  let refused = 0

  for (const observation of observations) {
    increment(currencies, observation.plan.amount.currency)
    switch (observation.observed._tag) {
      case "state":
        increment(states, observation.observed.state)
        for (const account of observation.observed.accounts) {
          increment(accounts, account)
        }
        attempts += observation.observed.accounts.length
        break
      case "error":
        increment(errors, observation.observed.code)
        if (breakerRefusal(observation.plan, observation.observed)) {
          refused += 1
        }
        break
      case "transport":
        increment(errors, "transport")
        break
      default: {
        const unreachable: never = observation.observed
        return unreachable
      }
    }
    const mismatch = mismatchOf(observation.plan, observation.observed)
    if (mismatch !== undefined) {
      mismatches.push(mismatch)
    }
  }

  for (const result of followups) {
    switch (result.step._tag) {
      case "advance":
        counts.advanced += 1
        break
      case "capture":
        counts.captured += 1
        break
      case "refund":
        counts.refunded += 1
        break
      case "cancel":
        counts.canceled += 1
        break
      default: {
        const unreachable: never = result.step
        return unreachable
      }
    }
    if (!result.ok) {
      counts.failed += 1
    }
  }

  return {
    payments: observations.length,
    attempts,
    refused,
    states: entriesOf(states),
    currencies: entriesOf(currencies),
    accounts: entriesOf(accounts),
    errors: entriesOf(errors),
    volume: volumeOf(observations),
    followups: counts,
    mismatches
  }
}

export const formatMinor = (amount: bigint, currency: SeedCurrency): string => {
  const exponent = currencyExponents[currency]
  if (exponent === 0) {
    return amount.toString()
  }
  const scale = 10n ** BigInt(exponent)
  const whole = amount / scale
  const fraction = (amount % scale).toString().padStart(exponent, "0")
  return `${whole}.${fraction}`
}

const table = (title: string, rows: ReadonlyArray<CountEntry>): ReadonlyArray<string> =>
  rows.length === 0
    ? [`${title}: none`]
    : [title, ...rows.map(([key, count]) => `  ${key.padEnd(24, " ")} ${String(count).padStart(6, " ")}`)]

export const renderSummary = (summary: SeedSummary, seed: string): ReadonlyArray<string> => [
  `seed "${seed}"`,
  `payments: ${summary.payments}  attempts: ${summary.attempts}  refused by open breakers: ${summary.refused}`,
  ...table("states at creation", summary.states),
  ...table("currencies", summary.currencies),
  ...table("connector accounts (payments)", summary.accounts),
  ...table("error codes", summary.errors),
  "authorized volume",
  ...summary.volume.map(
    (entry) => `  ${entry.currency.padEnd(4, " ")} ${formatMinor(entry.amount, entry.currency).padStart(16, " ")}`
  ),
  `follow-ups: ${summary.followups.advanced} 3DS advanced, ${summary.followups.captured} captured, ` +
    `${summary.followups.refunded} refunded, ${summary.followups.canceled} canceled, ${summary.followups.failed} failed`,
  summary.mismatches.length === 0
    ? "expectations: every simulated outcome matched its plan"
    : `expectations: ${summary.mismatches.length} mismatch(es)\n${summary.mismatches
        .slice(0, 10)
        .map((line) => `  ${line}`)
        .join("\n")}`
]
