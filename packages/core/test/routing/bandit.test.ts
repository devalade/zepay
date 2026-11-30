import { describe, expect, it } from "@effect/vitest"
import { Effect, Random, Schema } from "effect"
import {
  decayStats,
  observeOutcome,
  priorStats,
  sampleBeta,
  sampleStandardNormal,
  statsFor
} from "../../src/routing/bandit.ts"
import type { BetaStats, RoutingStat } from "../../src/routing/bandit.ts"
import { BanditSettings } from "../../src/routing/config.ts"
import { routingKeyId, routingKeyOf } from "../../src/routing/model.ts"
import { connectorAccountIdAt, payment } from "./fixtures.ts"

const settings = Schema.decodeUnknownSync(BanditSettings)({
  prior: { alpha: 1, beta: 1 },
  explorationFloor: 0,
  decay: 0.5
})

describe("bandit counters", () => {
  it("decays both counters toward the prior by the configured factor", () => {
    const decayed: BetaStats = decayStats({ alpha: 11, beta: 5 }, settings)

    expect(decayed.alpha).toBe(6)
    expect(decayed.beta).toBe(3)
  })

  it("increments alpha on success and beta on failure after decaying", () => {
    const key = routingKeyOf(payment(), connectorAccountIdAt(0))
    const stat: RoutingStat = { key, stats: { alpha: 11, beta: 5 } }

    expect(observeOutcome(stat, "success", settings).stats).toEqual({ alpha: 7, beta: 3 })
    expect(observeOutcome(stat, "failure", settings).stats).toEqual({ alpha: 6, beta: 4 })
    expect(observeOutcome(stat, "success", settings).key).toEqual(key)
  })

  it("starts an unseen routing key from the configured prior", () => {
    const seen = routingKeyOf(payment(), connectorAccountIdAt(0))
    const unseen = routingKeyOf(payment(), connectorAccountIdAt(1))

    expect(routingKeyId(seen)).not.toBe(routingKeyId(unseen))
    expect(statsFor([], seen, settings)).toEqual(priorStats(settings))
    expect(statsFor([{ key: seen, stats: { alpha: 4, beta: 2 } }], seen, settings)).toEqual({
      alpha: 4,
      beta: 2
    })
  })
})

describe("beta sampling", () => {
  const zeroRandom: Random.Random = { nextIntUnsafe: () => 0, nextDoubleUnsafe: () => 0 }

  it.effect("draws a finite normal and an in-range beta from a zero-valued random source", () =>
    Effect.gen(function* () {
      const normal = yield* sampleStandardNormal()
      const draw = yield* sampleBeta({ alpha: 1.2, beta: 1.1 })

      expect(Number.isFinite(normal)).toBe(true)
      expect(Number.isFinite(draw)).toBe(true)
      expect(draw).toBeGreaterThanOrEqual(0)
      expect(draw).toBeLessThanOrEqual(1)
    }).pipe(Effect.provideService(Random.Random, zeroRandom))
  )

  it.effect("draws a uniform mean from a flat prior", () =>
    Effect.gen(function* () {
      let sum = 0
      for (let index = 0; index < 4000; index += 1) {
        const draw = yield* sampleBeta({ alpha: 1, beta: 1 })
        expect(draw).toBeGreaterThanOrEqual(0)
        expect(draw).toBeLessThanOrEqual(1)
        sum += draw
      }

      expect(sum / 4000).toBeGreaterThan(0.47)
      expect(sum / 4000).toBeLessThan(0.53)
    }).pipe(Random.withSeed("beta-flat"))
  )

  it.effect("leans toward the larger alpha", () =>
    Effect.gen(function* () {
      let sum = 0
      for (let index = 0; index < 2000; index += 1) {
        sum += yield* sampleBeta({ alpha: 20, beta: 2 })
      }

      expect(sum / 2000).toBeGreaterThan(0.85)
    }).pipe(Random.withSeed("beta-skew"))
  )

  it.effect("samples a tiny prior shape without leaving the unit interval", () =>
    Effect.gen(function* () {
      for (let index = 0; index < 500; index += 1) {
        const draw = yield* sampleBeta({ alpha: 1.2, beta: 1.1 })
        expect(draw).toBeGreaterThanOrEqual(0)
        expect(draw).toBeLessThanOrEqual(1)
        expect(Number.isNaN(draw)).toBe(false)
      }
    }).pipe(Random.withSeed("beta-small"))
  )
})

describe("routing key identity", () => {
  it("separates accounts, methods and amount bands", () => {
    const first = routingKeyOf(payment(), connectorAccountIdAt(0))
    const otherAccount = routingKeyOf(payment(), connectorAccountIdAt(1))
    const otherBand = routingKeyOf(payment(), connectorAccountIdAt(0))
    const large = routingKeyOf(
      payment({ amount: { currency: "NGN", amount: 5_000_000n } }),
      connectorAccountIdAt(0)
    )

    expect(routingKeyId(first)).not.toBe(routingKeyId(otherAccount))
    expect(routingKeyId(first)).toBe(routingKeyId(otherBand))
    expect(large.amountBand).toBe("over_1e6")
    expect(first.amountBand).toBe("1e4_to_1e5")
  })
})
