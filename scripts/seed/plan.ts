export const seedCurrencies = ["NGN", "GHS", "KES", "XOF", "EUR", "USD"] as const

export type SeedCurrency = (typeof seedCurrencies)[number]

export const currencyExponents: Readonly<Record<SeedCurrency, number>> = {
  NGN: 2,
  GHS: 2,
  KES: 2,
  XOF: 0,
  EUR: 2,
  USD: 2
}

export const seedScenarios = ["approve", "decline", "unavailable", "timeout", "three_ds", "manual"] as const

export type Scenario = (typeof seedScenarios)[number]

export type CardToken = "visa" | "mastercard" | "verve" | "amex"

export type MethodPlan =
  | { readonly _tag: "card"; readonly token: CardToken | "three_ds" }
  | {
      readonly _tag: "mobile_money"
      readonly provider: "mtn" | "orange" | "mpesa"
      readonly phoneNumber: string
    }
  | { readonly _tag: "bank_transfer" }
  | { readonly _tag: "wallet_redirect"; readonly provider: string }

export type CapturedState = "succeeded" | "requires_capture" | "requires_action"

export type ExpectedOutcome =
  | { readonly _tag: "state"; readonly state: CapturedState }
  | { readonly _tag: "error"; readonly code: "payment_declined" | "all_connectors_failed" }

export interface PaymentPlan {
  /** Position in the deterministic plan. Follow-up steps address a payment by this index. */
  readonly index: number
  readonly scenario: Scenario
  readonly amount: { readonly currency: SeedCurrency; readonly amount: string }
  readonly method: MethodPlan
  readonly captureMode: "automatic" | "manual"
  readonly expected: ExpectedOutcome
}

export type FollowupStep =
  | { readonly _tag: "advance"; readonly index: number }
  | { readonly _tag: "capture"; readonly index: number; readonly sharePct: number }
  | { readonly _tag: "refund"; readonly index: number; readonly sharePct: number; readonly reason: string }
  | { readonly _tag: "cancel"; readonly index: number }

export interface OutageWindow {
  /** Inclusive plan index. */
  readonly start: number
  /** Exclusive plan index. */
  readonly end: number
}

export interface SeedPlan {
  readonly seed: string
  readonly payments: ReadonlyArray<PaymentPlan>
  readonly followups: ReadonlyArray<FollowupStep>
  readonly outage: OutageWindow
}

export interface PlanOptions {
  readonly seed: string
  readonly payments: number
}

const minimumPayments = 36

export const defaultPayments = 2000

interface CurrencyProfile {
  readonly currency: SeedCurrency
  readonly weight: number
  readonly minMinor: bigint
  readonly maxMinor: bigint
}

// Ranges read as real ticket sizes in minor units: a 2,000 to 250,000 naira
// basket, a 20 to 3,000 cedi one, and so on.
const currencyProfiles: ReadonlyArray<CurrencyProfile> = [
  { currency: "NGN", weight: 34, minMinor: 200_000n, maxMinor: 25_000_000n },
  { currency: "GHS", weight: 10, minMinor: 2000n, maxMinor: 300_000n },
  { currency: "KES", weight: 16, minMinor: 20_000n, maxMinor: 4_000_000n },
  { currency: "XOF", weight: 20, minMinor: 1000n, maxMinor: 150_000n },
  { currency: "EUR", weight: 12, minMinor: 500n, maxMinor: 60_000n },
  { currency: "USD", weight: 8, minMinor: 500n, maxMinor: 70_000n }
]

interface ScenarioProfile {
  readonly scenario: Scenario
  readonly weight: number
}

const scenarioProfiles: ReadonlyArray<ScenarioProfile> = [
  { scenario: "approve", weight: 69 },
  { scenario: "decline", weight: 8 },
  { scenario: "unavailable", weight: 6 },
  { scenario: "timeout", weight: 5 },
  { scenario: "three_ds", weight: 6 },
  { scenario: "manual", weight: 6 }
]

const cardTokens: ReadonlyArray<CardToken> = ["visa", "mastercard", "verve", "amex"]

const mobileProviders = ["mtn", "orange", "mpesa"] as const

type Draw = () => number

export const seedValue = (text: string): number => {
  let hash = 0x81_1c_9d_c5
  for (const character of text) {
    hash ^= character.codePointAt(0) ?? 0
    hash = Math.imul(hash, 0x01_00_01_93)
  }
  return hash >>> 0
}

const makeDraw = (seedNumber: number): Draw => {
  let state = seedNumber >>> 0
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
}

const pickWeighted = <T>(
  draw: number,
  entries: ReadonlyArray<{ readonly value: T; readonly weight: number }>
): T => {
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0)
  let cursor = draw * total
  for (const entry of entries) {
    if (cursor < entry.weight) {
      return entry.value
    }
    cursor -= entry.weight
  }
  const last = entries.at(-1)
  if (last === undefined) {
    throw new Error("pickWeighted needs at least one entry")
  }
  return last.value
}

const currencyProfileOf = (currency: SeedCurrency): CurrencyProfile => {
  const profile = currencyProfiles.find((entry) => entry.currency === currency)
  if (profile === undefined) {
    throw new Error(`no profile for ${currency}`)
  }
  return profile
}

/** The simulator reads the last four minor digits, so a forced outcome sets them. */
const forcedAmount = (amount: bigint, suffix: bigint): bigint => {
  const base = amount - (amount % 10_000n)
  return base + suffix
}

/** A multiple of 100 cannot end in 0002 or 0408, and 0500 is bumped out of the way. */
const neutralAmount = (amount: bigint): bigint => (amount % 10_000n === 500n ? amount + 100n : amount)

const amountFor = (profile: CurrencyProfile, scenario: Scenario, draw: Draw): bigint => {
  const span = profile.maxMinor - profile.minMinor
  const offset = BigInt(Math.floor(draw() * Number(span)))
  const rounded = profile.minMinor + offset - ((profile.minMinor + offset) % 100n)
  switch (scenario) {
    case "decline":
      return forcedAmount(rounded, 2n)
    case "unavailable":
      return forcedAmount(rounded, 500n)
    case "timeout":
      return forcedAmount(rounded, 408n)
    default:
      return neutralAmount(rounded)
  }
}

const methodFor = (scenario: Scenario, draw: Draw): MethodPlan => {
  if (scenario === "three_ds") {
    return { _tag: "card", token: "three_ds" }
  }
  const kind = pickWeighted(draw(), [
    { value: "card", weight: 60 },
    { value: "mobile_money", weight: 25 },
    { value: "bank_transfer", weight: 10 },
    { value: "wallet_redirect", weight: 5 }
  ])
  switch (kind) {
    case "card": {
      const token = cardTokens[Math.floor(draw() * cardTokens.length)] ?? "visa"
      return { _tag: "card", token }
    }
    case "mobile_money": {
      const provider = mobileProviders[Math.floor(draw() * mobileProviders.length)] ?? "mtn"
      return { _tag: "mobile_money", provider, phoneNumber: "+2348030000000" }
    }
    case "bank_transfer":
      return { _tag: "bank_transfer" }
    default:
      return { _tag: "wallet_redirect", provider: "simulator" }
  }
}

const expectedOf = (scenario: Scenario): ExpectedOutcome => {
  switch (scenario) {
    case "approve":
      return { _tag: "state", state: "succeeded" }
    case "manual":
      return { _tag: "state", state: "requires_capture" }
    case "three_ds":
      return { _tag: "state", state: "requires_action" }
    case "decline":
      return { _tag: "error", code: "payment_declined" }
    case "unavailable":
    case "timeout":
      return { _tag: "error", code: "all_connectors_failed" }
    default: {
      const unreachable: never = scenario
      return unreachable
    }
  }
}

const paymentAt = (index: number, seedNumber: number): PaymentPlan => {
  const draw = makeDraw(seedNumber + index * 2_654_435_761)
  // The opening block walks every currency across every scenario once, so a
  // small plan still covers the whole matrix and the summary has each class.
  const scenario =
    index < seedScenarios.length * seedCurrencies.length
      ? (seedScenarios[index % seedScenarios.length] ?? "approve")
      : pickWeighted(
          draw(),
          scenarioProfiles.map((entry) => ({ value: entry.scenario, weight: entry.weight }))
        )
  const currency =
    index < seedScenarios.length * seedCurrencies.length
      ? (seedCurrencies[Math.floor(index / seedScenarios.length) % seedCurrencies.length] ?? "NGN")
      : pickWeighted(
          draw(),
          currencyProfiles.map((entry) => ({ value: entry.currency, weight: entry.weight }))
        )
  const amount = amountFor(currencyProfileOf(currency), scenario, draw)
  return {
    index,
    scenario,
    amount: { currency, amount: amount.toString() },
    method: methodFor(scenario, draw),
    captureMode: scenario === "manual" ? "manual" : "automatic",
    expected: expectedOf(scenario)
  }
}

interface FollowupCursor {
  manual: number
  approve: number
}

const captureShare = (draw: Draw): number => (draw() < 0.25 ? 100 : 40 + Math.floor(draw() * 40))

const followupsOf = (payments: ReadonlyArray<PaymentPlan>, seedNumber: number): ReadonlyArray<FollowupStep> => {
  const advances: Array<FollowupStep> = []
  const captures: Array<FollowupStep> = []
  const cancels: Array<FollowupStep> = []
  const refunds: Array<FollowupStep> = []
  const cursor: FollowupCursor = { manual: 0, approve: 0 }
  for (const payment of payments) {
    const draw = makeDraw(seedNumber + payment.index * 40_503 + 7)
    switch (payment.scenario) {
      case "manual": {
        const step = cursor.manual
        cursor.manual += 1
        if (step === 0) {
          captures.push({ _tag: "capture", index: payment.index, sharePct: 60 })
        } else if (step === 1) {
          captures.push({ _tag: "capture", index: payment.index, sharePct: 100 })
        } else if (step === 2) {
          cancels.push({ _tag: "cancel", index: payment.index })
        } else if (draw() < 0.55) {
          captures.push({ _tag: "capture", index: payment.index, sharePct: captureShare(draw) })
        } else if (draw() < 0.75) {
          cancels.push({ _tag: "cancel", index: payment.index })
        }
        break
      }
      case "three_ds": {
        // The inbound-webhook path completes the challenge and leaves the hold in
        // requires_capture without recording the attempt as authorized, so a
        // capture after it is refused today. Advance the challenge, stop there.
        advances.push({ _tag: "advance", index: payment.index })
        break
      }
      case "approve": {
        const step = cursor.approve
        cursor.approve += 1
        if (step === 0) {
          refunds.push({ _tag: "refund", index: payment.index, sharePct: 100, reason: "seed full refund" })
        } else if (step === 1 || (step > 1 && draw() < 0.16)) {
          refunds.push({
            _tag: "refund",
            index: payment.index,
            sharePct: step === 1 ? 35 : 100,
            reason: step === 1 ? "seed partial refund" : "seed customer request"
          })
        }
        break
      }
      default:
        break
    }
  }
  return [...advances, ...captures, ...cancels, ...refunds]
}

export const buildPlan = (options: PlanOptions): SeedPlan => {
  if (!Number.isInteger(options.payments) || options.payments < minimumPayments) {
    throw new Error(`--payments must be an integer of at least ${minimumPayments}`)
  }
  if (options.seed.trim().length === 0) {
    throw new Error("--seed must not be blank")
  }
  const seedNumber = seedValue(options.seed)
  const payments = Array.from({ length: options.payments }, (_, index) => paymentAt(index, seedNumber))
  const start = Math.floor(options.payments * 0.45)
  const size = Math.max(minimumPayments, Math.floor(options.payments * 0.04))
  return {
    seed: options.seed,
    payments,
    followups: followupsOf(payments, seedNumber),
    outage: { start, end: Math.min(options.payments, start + size) }
  }
}

export const totalMinor = (payments: ReadonlyArray<PaymentPlan>): bigint =>
  payments.reduce((sum, payment) => sum + BigInt(payment.amount.amount), 0n)

export const isPartialShare = (sharePct: number): boolean => sharePct > 0 && sharePct < 100
