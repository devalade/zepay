import type { ConnectorError } from "@zepay/domain"
import { Effect, Random, Schema } from "effect"
import type { BanditSettings } from "./config.ts"
import { RoutingKey as RoutingKeySchema, routingKeyId } from "./model.ts"
import type { RoutingKey } from "./model.ts"

export const BetaStats = Schema.Struct({
  alpha: Schema.Finite.check(Schema.isGreaterThan(0)),
  beta: Schema.Finite.check(Schema.isGreaterThan(0))
})

export type BetaStats = typeof BetaStats.Type

export const RoutingStat = Schema.Struct({
  key: RoutingKeySchema,
  stats: BetaStats,
  /** How long the provider usually takes to answer, once it has. */
  answerMs: Schema.optionalKey(Schema.Finite)
})

export type RoutingStat = typeof RoutingStat.Type

export const routingOutcomes = ["success", "failure"] as const

export const RoutingOutcome = Schema.Literals(routingOutcomes)

export type RoutingOutcome = typeof RoutingOutcome.Type

/** One thing learned about one provider account. Either half may be missing. */
export const RoutingObservation = Schema.Struct({
  key: RoutingKeySchema,
  outcome: Schema.optionalKey(RoutingOutcome),
  answerMs: Schema.optionalKey(Schema.Finite)
})

export type RoutingObservation = typeof RoutingObservation.Type

export const priorStats = (settings: BanditSettings): BetaStats => ({
  alpha: settings.prior.alpha,
  beta: settings.prior.beta
})

export const decayStats = (stats: BetaStats, settings: BanditSettings): BetaStats => ({
  alpha: settings.prior.alpha + (stats.alpha - settings.prior.alpha) * settings.decay,
  beta: settings.prior.beta + (stats.beta - settings.prior.beta) * settings.decay
})

const lentTries = 10

const triesOf = (stats: BetaStats, settings: BanditSettings) => ({
  succeeded: Math.max(0, stats.alpha - settings.prior.alpha),
  failed: Math.max(0, stats.beta - settings.prior.beta)
})

const withTries = (
  base: BetaStats,
  entries: ReadonlyArray<RoutingStat>,
  settings: BanditSettings
): BetaStats =>
  entries.reduce((total, entry) => {
    const { succeeded, failed } = triesOf(entry.stats, settings)
    return { alpha: total.alpha + succeeded, beta: total.beta + failed }
  }, base)

/** Keeps the share a wider record shows, but never lets it weigh more than a few tries. */
const lend = (stats: BetaStats, settings: BanditSettings): BetaStats => {
  const { succeeded, failed } = triesOf(stats, settings)
  const weight = Math.min(1, lentTries / Math.max(succeeded + failed, lentTries))
  return {
    alpha: settings.prior.alpha + succeeded * weight,
    beta: settings.prior.beta + failed * weight
  }
}

/**
 * Before networks were learned apart, a mobile money payment counted as soon as
 * the provider asked the shopper, paid or not. Those rows say nothing.
 */
const countsPaid = ({ method, network, direction }: RoutingKey): boolean =>
  method !== "mobile_money" || network !== undefined || direction === "payout"

/** Whether the account has a record on this very network, not only near it. */
export const knowsNetwork = (stats: ReadonlyArray<RoutingStat>, key: RoutingKey): boolean =>
  stats.some(
    ({ key: other }) =>
      other.connectorAccountId === key.connectorAccountId &&
      other.country === key.country &&
      other.currency === key.currency &&
      other.method === key.method &&
      other.network === key.network
  )

/**
 * What an account's record says about this kind of payment. With few payments
 * of the same size, it leans on the other sizes on the same network, and before
 * those on the whole country and method. Its own payments soon outweigh both.
 */
export const recordFor = (
  stats: ReadonlyArray<RoutingStat>,
  key: RoutingKey,
  settings: BanditSettings
): BetaStats => {
  const id = routingKeyId(key)
  const similar = stats.filter(
    ({ key: other }) =>
      countsPaid(other) &&
      other.connectorAccountId === key.connectorAccountId &&
      other.method === key.method &&
      other.currency === key.currency &&
      other.country === key.country &&
      (other.direction ?? "payment") === (key.direction ?? "payment")
  )
  const exact = similar.filter((entry) => routingKeyId(entry.key) === id)
  const otherSizes = similar.filter(
    (entry) => entry.key.network === key.network && entry.key.amountBand !== key.amountBand
  )
  const otherNetworks = similar.filter((entry) => entry.key.network !== key.network)
  const wide = lend(withTries(priorStats(settings), otherNetworks, settings), settings)
  const near = lend(withTries(wide, otherSizes, settings), settings)
  return withTries(near, exact, settings)
}

const answerMemory = 0.9

/** How long a provider usually takes, with the last answers weighing the most. */
export const observeAnswer = (stat: RoutingStat, answerMs: number): RoutingStat => ({
  ...stat,
  answerMs: stat.answerMs === undefined ? answerMs : stat.answerMs * answerMemory + answerMs * (1 - answerMemory)
})

/**
 * What a failed attempt says about the provider. Nothing when the shopper's own
 * account or card stopped the payment: any provider would have been refused.
 */
export const outcomeOfError = (error: ConnectorError): RoutingOutcome | undefined => {
  if (error._tag !== "ConnectorDeclined") {
    return "failure"
  }
  switch (error.declineCode) {
    case "insufficient_funds":
    case "limit_exceeded":
    case "expired_card":
    case "incorrect_cvc":
    case "lost_or_stolen":
      return undefined
    case "do_not_honor":
    case "fraud_suspected":
    case "authentication_required":
    case "card_not_supported":
    case "currency_not_supported":
    case "processing_error":
    case "generic_decline":
      return "failure"
  }
}

export const observeOutcome = (
  stat: RoutingStat,
  outcome: RoutingOutcome,
  settings: BanditSettings
): RoutingStat => {
  const decayed = decayStats(stat.stats, settings)
  return {
    ...stat,
    stats:
      outcome === "success"
        ? { alpha: decayed.alpha + 1, beta: decayed.beta }
        : { alpha: decayed.alpha, beta: decayed.beta + 1 }
  }
}

const maxGammaAttempts = 100

// Random.next is a half-open [0, 1), so a zero draw would make the log
// infinite; clamping keeps the normal finite and leaves every other draw
// unchanged.
export const sampleStandardNormal = Effect.fnUntraced(function* (): Effect.fn.Return<number, never> {
  const first = yield* Random.next
  const second = yield* Random.next
  return (
    Math.sqrt(-2 * Math.log(Math.max(first, Number.MIN_VALUE))) * Math.cos(2 * Math.PI * second)
  )
})

// Marsaglia and Tsang's gamma sampler. A shape below one is boosted by one and
// scaled with a U^(1/shape) draw, which keeps Beta(alpha, beta) exact for the
// small priors a new connector account starts from.
const sampleGamma = Effect.fnUntraced(function* (
  shape: number
): Effect.fn.Return<number, never> {
  const boosted = shape < 1
  const adjusted = boosted ? shape + 1 : shape
  const center = adjusted - 1 / 3
  const spread = 1 / (3 * Math.sqrt(center))
  for (let attempt = 0; attempt < maxGammaAttempts; attempt += 1) {
    const normal = yield* sampleStandardNormal()
    const cube = (1 + spread * normal) ** 3
    if (cube <= 0) {
      continue
    }
    const uniform = yield* Random.next
    const accepted =
      Math.log(uniform) <
      0.5 * normal * normal + center - center * cube + center * Math.log(cube)
    if (accepted) {
      const sample = center * cube
      if (!boosted) {
        return sample
      }
      const scale = yield* Random.next
      return sample * scale ** (1 / shape)
    }
  }
  return adjusted
})

export const sampleBeta = Effect.fn("routing.sampleBeta")(function* (
  stats: BetaStats
): Effect.fn.Return<number, never> {
  const positive = yield* sampleGamma(stats.alpha)
  const negative = yield* sampleGamma(stats.beta)
  const total = positive + negative
  return total > 0 ? positive / total : 0.5
})
