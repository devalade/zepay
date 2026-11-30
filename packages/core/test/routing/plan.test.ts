import { describe, expect, it } from "@effect/vitest"
import type { RoutingDecision } from "@zepay/domain"
import { Effect, Random } from "effect"
import { observeOutcome, priorStats } from "../../src/routing/bandit.ts"
import type { RoutingStat } from "../../src/routing/bandit.ts"
import { routingKeyId, routingKeyOf } from "../../src/routing/model.ts"
import { planRoute } from "../../src/routing/plan.ts"
import type { RoutingInput } from "../../src/routing/plan.ts"
import {
  account,
  at,
  config,
  connectorAccountIdAt,
  payment,
  paymentIdAt
} from "./fixtures.ts"
import type { RoutingAccount, RoutingPayment } from "../../src/routing/model.ts"

const firstId = connectorAccountIdAt(0)
const secondId = connectorAccountIdAt(1)

const routingInput = (options: {
  readonly accounts: ReadonlyArray<RoutingAccount>
  readonly config?: RoutingInput["config"]
  readonly payment?: RoutingPayment
  readonly stats?: ReadonlyArray<RoutingStat>
  readonly at?: RoutingInput["at"]
}): RoutingInput => ({
  config: options.config ?? config({}),
  payment: options.payment ?? payment(),
  accounts: options.accounts,
  stats: options.stats ?? [],
  at: options.at ?? at(1000)
})

const ids = (decision: RoutingDecision): ReadonlyArray<string> =>
  decision.candidates.map((candidate) => candidate.connectorAccountId)

const track = (
  stats: ReadonlyArray<RoutingStat>,
  key: ReturnType<typeof routingKeyOf>,
  outcome: "success" | "failure",
  settings: RoutingInput["config"]["bandit"]
): ReadonlyArray<RoutingStat> => {
  const id = routingKeyId(key)
  const existing = stats.find((entry) => routingKeyId(entry.key) === id)
  const observed = observeOutcome(existing ?? { key, stats: priorStats(settings) }, outcome, settings)
  return [...stats.filter((entry) => routingKeyId(entry.key) !== id), observed]
}

describe("eligibility", () => {
  it.effect("drops an account that does not support the payment method", () =>
    Effect.gen(function* () {
      const decision = yield* planRoute(
        routingInput({
          accounts: [
            account({ connectorAccountId: firstId }),
            account({ connectorAccountId: secondId, methods: ["mobile_money"] })
          ]
        })
      ).pipe(Random.withSeed("eligibility-method"))

      expect(decision.strategy).toBe("only_eligible")
      expect(ids(decision)).toEqual([firstId])
    })
  )

  it.effect("drops a disabled account", () =>
    Effect.gen(function* () {
      const decision = yield* planRoute(
        routingInput({
          accounts: [
            account({ connectorAccountId: firstId, enabled: false }),
            account({ connectorAccountId: secondId })
          ]
        })
      ).pipe(Random.withSeed("eligibility-disabled"))

      expect(ids(decision)).toEqual([secondId])
    })
  )

  it.effect("drops an open breaker and admits the account again after cooldown", () =>
    Effect.gen(function* () {
      const accounts = [
        account({ connectorAccountId: firstId, breaker: { _tag: "open", openedAt: at(0) } }),
        account({ connectorAccountId: secondId })
      ]

      const duringCooldown = yield* planRoute(routingInput({ accounts })).pipe(
        Random.withSeed("breaker-cooling")
      )
      const afterCooldown = yield* planRoute(routingInput({ accounts, at: at(31_000) })).pipe(
        Random.withSeed("breaker-ready")
      )

      expect(ids(duringCooldown)).toEqual([secondId])
      expect(afterCooldown.strategy).toBe("bandit")
      expect(ids(afterCooldown)).toHaveLength(2)
    })
  )

  it.effect("fails with NoEligibleConnector when nothing is eligible", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(
        planRoute(
          routingInput({
            accounts: [account({ connectorAccountId: firstId, enabled: false })]
          })
        )
      )

      expect(result._tag).toBe("Failure")
      if (result._tag === "Failure") {
        expect(result.failure._tag).toBe("NoEligibleConnector")
      }
    })
  )
})

describe("rules", () => {
  it.effect("takes the first matching rule in configuration order", () =>
    Effect.gen(function* () {
      const accounts = [
        account({ connectorAccountId: firstId }),
        account({ connectorAccountId: secondId })
      ]
      const genericFirst = config({
        rules: [
          { id: "ngn-any", when: { currency: "NGN" }, accounts: [firstId, secondId] },
          { id: "ngn-card", when: { method: "card" }, accounts: [secondId, firstId] }
        ]
      })
      const specificFirst = config({
        rules: [
          { id: "ngn-card", when: { method: "card" }, accounts: [secondId, firstId] },
          { id: "ngn-any", when: { currency: "NGN" }, accounts: [firstId, secondId] }
        ]
      })

      const generic = yield* planRoute(
        routingInput({ accounts, config: genericFirst })
      ).pipe(Random.withSeed("rules-generic"))
      const specific = yield* planRoute(
        routingInput({ accounts, config: specificFirst })
      ).pipe(Random.withSeed("rules-specific"))

      expect(generic.strategy).toBe("rule")
      expect(generic.ruleId).toBe("ngn-any")
      expect(ids(generic)).toEqual([firstId, secondId])
      expect(specific.ruleId).toBe("ngn-card")
      expect(ids(specific)).toEqual([secondId, firstId])
    })
  )

  it.effect("skips a matching rule whose accounts are all ineligible", () =>
    Effect.gen(function* () {
      const accounts = [
        account({ connectorAccountId: firstId }),
        account({ connectorAccountId: secondId }),
        account({ connectorAccountId: connectorAccountIdAt(2), methods: ["mobile_money"] })
      ]
      const routingConfig = config({
        rules: [
          { id: "momo-only", when: { currency: "NGN" }, accounts: [connectorAccountIdAt(2)] }
        ]
      })

      const decision = yield* planRoute(routingInput({ accounts, config: routingConfig })).pipe(
        Random.withSeed("rules-ineligible")
      )

      expect(decision.strategy).toBe("bandit")
      expect(ids(decision)).toHaveLength(2)
    })
  )

  it.effect("matches an amount band and a capture mode", () =>
    Effect.gen(function* () {
      const routingConfig = config({
        rules: [
          {
            id: "banded",
            when: { amount: { minMinor: "5000", maxMinor: "20000" }, captureMode: "automatic" },
            accounts: [secondId, firstId]
          }
        ]
      })
      const accounts = [
        account({ connectorAccountId: firstId }),
        account({ connectorAccountId: secondId })
      ]

      const inside = yield* planRoute(routingInput({ accounts, config: routingConfig })).pipe(
        Random.withSeed("band-inside")
      )
      const outside = yield* planRoute(
        routingInput({ accounts, config: routingConfig, payment: payment({ amount: { currency: "NGN", amount: 100n } }) })
      ).pipe(Random.withSeed("band-outside"))

      expect(inside.ruleId).toBe("banded")
      expect(outside.strategy).toBe("bandit")
    })
  )
})

describe("volume split", () => {
  const splitConfig = config({
    split: {
      weights: [
        { connectorAccountId: firstId, weight: 70 },
        { connectorAccountId: secondId, weight: 30 }
      ]
    }
  })

  it.effect("orders the same payment identically whatever the random seed is", () =>
    Effect.gen(function* () {
      const accounts = [
        account({ connectorAccountId: firstId }),
        account({ connectorAccountId: secondId })
      ]
      const input = routingInput({ accounts, config: splitConfig, payment: payment({ paymentId: paymentIdAt(7) }) })

      const first = yield* planRoute(input).pipe(Random.withSeed("split-seed-a"))
      const second = yield* planRoute(input).pipe(Random.withSeed("split-seed-b"))

      expect(first.strategy).toBe("volume_split")
      expect(ids(first)).toEqual(ids(second))
    })
  )

  it.effect("lands within three points of the weights over 10,000 payment ids", () =>
    Effect.gen(function* () {
      const accounts = [
        account({ connectorAccountId: firstId }),
        account({ connectorAccountId: secondId })
      ]
      let firstShare = 0
      for (let index = 0; index < 10_000; index += 1) {
        const decision = yield* planRoute(
          routingInput({
            accounts,
            config: splitConfig,
            payment: payment({ paymentId: paymentIdAt(index) })
          })
        )
        if (decision.candidates[0].connectorAccountId === firstId) {
          firstShare += 1
        }
      }

      expect(firstShare / 10_000).toBeGreaterThan(0.67)
      expect(firstShare / 10_000).toBeLessThan(0.73)
    }).pipe(Random.withSeed("split-distribution"))
  )

  it.effect("places accounts outside the split after the weighted ones", () =>
    Effect.gen(function* () {
      const unweighted = connectorAccountIdAt(2)
      const decision = yield* planRoute(
        routingInput({
          accounts: [
            account({ connectorAccountId: firstId }),
            account({ connectorAccountId: secondId }),
            account({ connectorAccountId: unweighted })
          ],
          config: splitConfig,
          payment: payment({ paymentId: paymentIdAt(3) })
        })
      ).pipe(Random.withSeed("split-unweighted"))

      const orderedIds = ids(decision)
      expect(orderedIds).toHaveLength(3)
      expect([firstId, secondId]).toContain(orderedIds[0])
      expect(orderedIds.at(-1)).toBe(unweighted)
    })
  )
})

describe("bandit", () => {
  it.effect("shuffles the candidates once the exploration floor fires", () =>
    Effect.gen(function* () {
      const facts = payment()
      const strong = { alpha: 2000, beta: 1 }
      const weak = { alpha: 1, beta: 2000 }
      const accounts = [
        account({ connectorAccountId: firstId }),
        account({ connectorAccountId: secondId }),
        account({ connectorAccountId: connectorAccountIdAt(2) })
      ]
      const stats: ReadonlyArray<RoutingStat> = [
        { key: routingKeyOf(facts, firstId), stats: strong },
        { key: routingKeyOf(facts, secondId), stats: weak },
        { key: routingKeyOf(facts, connectorAccountIdAt(2)), stats: weak }
      ]
      const winners = (explorationFloor: number) =>
        Effect.gen(function* () {
          const routing = config({ bandit: { explorationFloor } })
          const collected: Array<string> = []
          for (let index = 0; index < 60; index += 1) {
            const decision = yield* planRoute(routingInput({ accounts, stats, config: routing }))
            collected.push(decision.candidates[0].connectorAccountId)
          }
          return collected
        })

      const exploit = yield* winners(0)
      const explore = yield* winners(1)

      expect(new Set(exploit)).toEqual(new Set([firstId]))
      expect(new Set(explore)).toEqual(new Set([firstId, secondId, connectorAccountIdAt(2)]))
    }).pipe(Random.withSeed("bandit-exploration-floor"))
  )

  it.effect("orders candidates by descending sampled score", () =>
    Effect.gen(function* () {
      const decision = yield* planRoute(
        routingInput({
          accounts: [
            account({ connectorAccountId: firstId }),
            account({ connectorAccountId: secondId }),
            account({ connectorAccountId: connectorAccountIdAt(2) })
          ],
          config: config({ bandit: { explorationFloor: 0 } })
        })
      ).pipe(Random.withSeed("bandit-order"))

      const scores = decision.candidates.map((candidate) => candidate.score)
      expect(decision.strategy).toBe("bandit")
      expect([...scores].toSorted((left, right) => right - left)).toEqual(scores)
    })
  )

  it.effect("makes the better connector win a clear majority of 10,000 payments", () =>
    Effect.gen(function* () {
      const routing = config({})
      const settings = routing.bandit
      const facts = payment()
      const accounts = [
        account({ connectorAccountId: firstId }),
        account({ connectorAccountId: secondId })
      ]
      let stats: ReadonlyArray<RoutingStat> = []
      let wins = 0
      for (let index = 0; index < 10_000; index += 1) {
        const decision = yield* planRoute({ config: routing, payment: facts, accounts, stats, at: at(1000) })
        const winner = decision.candidates[0].connectorAccountId
        const successRate = winner === firstId ? 0.9 : 0.5
        const roll = yield* Random.next
        stats = track(
          stats,
          routingKeyOf(facts, winner),
          roll < successRate ? "success" : "failure",
          settings
        )
        if (winner === firstId) {
          wins += 1
        }
      }

      expect(wins).toBeGreaterThan(8000)
    }).pipe(Random.withSeed("bandit-convergence"))
  )
})

const fixedFeeSchedule = (fixedMinor: bigint) => ({
  basisPoints: 0,
  fixed: [{ currency: "NGN" as const, amount: fixedMinor }],
  cap: []
})

describe("balanced cost routing", () => {
  const routedPayment = payment({ amount: { currency: "NGN", amount: 10_000n } })
  const statsAt = (
    accounts: ReadonlyArray<RoutingAccount>,
    approvals: ReadonlyArray<number>
  ): ReadonlyArray<RoutingStat> =>
    accounts.flatMap((entry, index) => {
      const approval = approvals[index]
      if (approval === undefined) {
        return []
      }
      return [
        {
          key: routingKeyOf(routedPayment, entry.connectorAccountId),
          stats: { alpha: approval * 100, beta: (1 - approval) * 100 }
        }
      ]
    })

  it.effect("picks the cheaper account when both approve about as often", () =>
    Effect.gen(function* () {
      const accounts = [
        account({ connectorAccountId: firstId, feeSchedule: fixedFeeSchedule(500n) }),
        account({ connectorAccountId: secondId, feeSchedule: fixedFeeSchedule(50n) })
      ]
      const decision = yield* planRoute({
        config: config({ optimize: "balanced", bandit: { explorationFloor: 0 } }),
        payment: routedPayment,
        accounts,
        stats: statsAt(accounts, [0.9, 0.87]),
        at: at(1000)
      })

      expect(decision.strategy).toBe("balanced")
      expect(decision.candidates[0]?.connectorAccountId).toBe(secondId)
      expect(decision.candidates[0]?.expectedFee).toEqual({
        currency: "NGN",
        amount: 50n
      })
      expect(decision.candidates[0]?.reason).toBe("lower cost at similar approval")
    })
  )

  it.effect("never picks a much worse approval for a lower fee", () =>
    Effect.gen(function* () {
      const accounts = [
        account({ connectorAccountId: firstId, feeSchedule: fixedFeeSchedule(500n) }),
        account({ connectorAccountId: secondId, feeSchedule: fixedFeeSchedule(0n) })
      ]
      const decision = yield* planRoute({
        config: config({ optimize: "balanced", bandit: { explorationFloor: 0 } }),
        payment: routedPayment,
        accounts,
        stats: statsAt(accounts, [0.9, 0.5]),
        at: at(1000)
      })

      expect(decision.candidates[0]?.connectorAccountId).toBe(firstId)
    })
  )
})
