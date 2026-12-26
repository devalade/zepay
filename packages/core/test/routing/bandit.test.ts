import { describe, expect, it } from "@effect/vitest"
import { ConnectorDeclined, ConnectorTimeout } from "@zepay/domain"
import { Effect, Random, Schema } from "effect"
import {
  decayStats,
  observeOutcome,
  outcomeOfError,
  priorStats,
  recordFor,
  sampleBeta,
  sampleStandardNormal
} from "../../src/routing/bandit.ts"
import type { BetaStats, RoutingStat } from "../../src/routing/bandit.ts"
import { BanditSettings, banditSettings } from "../../src/routing/config.ts"
import { routingKeyId, routingKeyOf } from "../../src/routing/model.ts"
import { connectorAccountIdAt, country, payment } from "./fixtures.ts"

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
    expect(recordFor([], seen, settings)).toEqual(priorStats(settings))
    expect(recordFor([{ key: seen, stats: { alpha: 4, beta: 2 } }], seen, settings)).toEqual({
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

  it.effect.each([
    { alpha: 0.5, beta: 0.5 },
    { alpha: 1, beta: 1 },
    { alpha: 2, beta: 1 },
    { alpha: 2, beta: 5 },
    { alpha: 9, beta: 1 },
    { alpha: 95, beta: 5 }
  ])("draws Beta($alpha, $beta) with its exact mean and spread", ({ alpha, beta }) =>
    Effect.gen(function* () {
      const count = 20_000
      const total = alpha + beta
      const mean = alpha / total
      const variance = (alpha * beta) / (total * total * (total + 1))
      let sum = 0
      let squares = 0
      for (let index = 0; index < count; index += 1) {
        const draw = yield* sampleBeta({ alpha, beta })
        sum += draw
        squares += (draw - mean) ** 2
      }

      expect(Math.abs(sum / count - mean)).toBeLessThan(4 * Math.sqrt(variance / count))
      expect(Math.abs(squares / count / variance - 1)).toBeLessThan(0.06)
    }).pipe(Random.withSeed("beta-exact"))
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

const share = (stats: BetaStats) => stats.alpha / (stats.alpha + stats.beta)

const declined = (declineCode: "insufficient_funds" | "generic_decline") =>
  new ConnectorDeclined({ declineCode, rawCode: "", rawMessage: "" })

describe("the record behind a choice", () => {
  const provider = connectorAccountIdAt(0)
  const benin = (network: "mtn" | "moov", amount: bigint) =>
    routingKeyOf(
      payment({
        amount: { currency: "XOF", amount },
        method: { _tag: "mobile_money", provider: network, phoneNumber: "+2290197123456" },
        country: country("BJ")
      }),
      provider
    )
  const wanted = benin("mtn", 5000n)

  it("keeps networks apart", () => {
    expect(routingKeyId(benin("mtn", 5000n))).not.toBe(routingKeyId(benin("moov", 5000n)))
  })

  it("starts even with nothing to go on", () => {
    expect(recordFor([], wanted, banditSettings)).toEqual({ alpha: 1, beta: 1 })
  })

  it("leans on other sizes when this one has no payments, but only a little", () => {
    const record = recordFor(
      [{ key: benin("mtn", 50_000n), stats: { alpha: 901, beta: 101 } }],
      wanted,
      banditSettings
    )
    expect(share(record)).toBeGreaterThan(0.75)
    expect(record.alpha + record.beta).toBeCloseTo(12)
  })

  it("lets its own payments outweigh what it borrowed", () => {
    const record = recordFor(
      [
        { key: benin("mtn", 50_000n), stats: { alpha: 1001, beta: 1 } },
        { key: benin("moov", 5000n), stats: { alpha: 1001, beta: 1 } },
        { key: wanted, stats: { alpha: 1, beta: 101 } }
      ],
      wanted,
      banditSettings
    )
    expect(share(record)).toBeLessThan(0.15)
  })

  it("ignores rows from when asking the shopper counted as paid", () => {
    const { network: _network, ...before } = wanted
    expect(recordFor([{ key: before, stats: { alpha: 500, beta: 1 } }], wanted, banditSettings)).toEqual({
      alpha: 1,
      beta: 1
    })
  })

  it("does not blame the provider for a shopper without money", () => {
    expect(outcomeOfError(declined("insufficient_funds"))).toBeUndefined()
    expect(outcomeOfError(declined("generic_decline"))).toBe("failure")
    expect(outcomeOfError(new ConnectorTimeout())).toBe("failure")
  })
})
