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
  stats: BetaStats
})

export type RoutingStat = typeof RoutingStat.Type

export const routingOutcomes = ["success", "failure"] as const

export const RoutingOutcome = Schema.Literals(routingOutcomes)

export type RoutingOutcome = typeof RoutingOutcome.Type

export const priorStats = (settings: BanditSettings): BetaStats => ({
  alpha: settings.prior.alpha,
  beta: settings.prior.beta
})

export const decayStats = (stats: BetaStats, settings: BanditSettings): BetaStats => ({
  alpha: settings.prior.alpha + (stats.alpha - settings.prior.alpha) * settings.decay,
  beta: settings.prior.beta + (stats.beta - settings.prior.beta) * settings.decay
})

export const statsFor = (
  stats: ReadonlyArray<RoutingStat>,
  key: RoutingKey,
  settings: BanditSettings
): BetaStats => {
  const id = routingKeyId(key)
  for (const entry of stats) {
    if (routingKeyId(entry.key) === id) {
      return entry.stats
    }
  }
  return priorStats(settings)
}

export const observeOutcome = (
  stat: RoutingStat,
  outcome: RoutingOutcome,
  settings: BanditSettings
): RoutingStat => {
  const decayed = decayStats(stat.stats, settings)
  return {
    key: stat.key,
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
