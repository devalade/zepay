import { describe, expect, it } from "@effect/vitest"
import { RoutingDecision } from "@zepay/domain"
import type { RoutingDecision as RoutingDecisionType } from "@zepay/domain"
import { Effect, Random, Schema } from "effect"
import { observeOutcome, priorStats } from "../../src/routing/bandit.ts"
import type { RoutingStat } from "../../src/routing/bandit.ts"
import { banditSettings } from "../../src/routing/config.ts"
import { routingKeyId, routingKeyOf } from "../../src/routing/model.ts"
import { planRoute } from "../../src/routing/plan.ts"
import type { RoutingInput } from "../../src/routing/plan.ts"
import { account, at, config, connectorAccountIdAt, country, payment } from "./fixtures.ts"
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

const ids = (decision: RoutingDecisionType): ReadonlyArray<string> =>
  decision.candidates.map((candidate) => candidate.connectorAccountId)

const track = (
  stats: ReadonlyArray<RoutingStat>,
  key: ReturnType<typeof routingKeyOf>,
  outcome: "success" | "failure"
): ReadonlyArray<RoutingStat> => {
  const id = routingKeyId(key)
  const existing = stats.find((entry) => routingKeyId(entry.key) === id)
  const observed = observeOutcome(existing ?? { key, stats: priorStats(banditSettings) }, outcome, banditSettings)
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

  it.effect("drops an account that does not support the currency", () =>
    Effect.gen(function* () {
      const decision = yield* planRoute(
        routingInput({
          accounts: [
            account({ connectorAccountId: firstId, currencies: ["GHS"] }),
            account({ connectorAccountId: secondId })
          ]
        })
      ).pipe(Random.withSeed("eligibility-currency"))

      expect(ids(decision)).toEqual([secondId])
    })
  )

  it.effect("drops an account that does not support the country", () =>
    Effect.gen(function* () {
      const decision = yield* planRoute(
        routingInput({
          accounts: [
            account({ connectorAccountId: firstId, countries: [country("GH")] }),
            account({ connectorAccountId: secondId })
          ]
        })
      ).pipe(Random.withSeed("eligibility-country"))

      expect(ids(decision)).toEqual([secondId])
    })
  )

  it.effect("drops an account that does not support the capture mode", () =>
    Effect.gen(function* () {
      const decision = yield* planRoute(
        routingInput({
          accounts: [
            account({ connectorAccountId: firstId, captureModes: ["manual"] }),
            account({ connectorAccountId: secondId })
          ]
        })
      ).pipe(Random.withSeed("eligibility-capture"))

      expect(ids(decision)).toEqual([secondId])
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

describe("success-rate learning", () => {
  it.effect("follows the account that approves more often", () =>
    Effect.gen(function* () {
      const facts = payment()
      const accounts = [
        account({ connectorAccountId: firstId }),
        account({ connectorAccountId: secondId })
      ]
      const stats: ReadonlyArray<RoutingStat> = [
        { key: routingKeyOf(facts, firstId), stats: { alpha: 2000, beta: 100 } },
        { key: routingKeyOf(facts, secondId), stats: { alpha: 100, beta: 2000 } }
      ]

      let wins = 0
      for (let index = 0; index < 200; index += 1) {
        const decision = yield* planRoute(routingInput({ accounts, stats }))
        if (decision.candidates[0].connectorAccountId === firstId) {
          wins += 1
        }
      }

      expect(wins).toBeGreaterThan(180)
    }).pipe(Random.withSeed("learning-follows-approvals"))
  )

  it.effect("makes the better connector win a clear majority of 10,000 payments", () =>
    Effect.gen(function* () {
      const routing = config({})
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
        stats = track(stats, routingKeyOf(facts, winner), roll < successRate ? "success" : "failure")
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
        config: config({ optimize: "balanced" }),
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
      expect(decision.candidates[0]?.reason).toBe("88% of recent payments approved")
      expect(decision.reason).toBe("Costs less, and approves about as many.")
    }).pipe(Random.withSeed("balanced-cheaper"))
  )

  it.effect("does not pick a much worse approval for a lower fee", () =>
    Effect.gen(function* () {
      const accounts = [
        account({ connectorAccountId: firstId, feeSchedule: fixedFeeSchedule(500n) }),
        account({ connectorAccountId: secondId, feeSchedule: fixedFeeSchedule(0n) })
      ]
      const decision = yield* planRoute({
        config: config({ optimize: "balanced" }),
        payment: routedPayment,
        accounts,
        stats: statsAt(accounts, [0.9, 0.5]),
        at: at(1000)
      })

      expect(decision.candidates[0]?.connectorAccountId).toBe(firstId)
    }).pipe(Random.withSeed("balanced-approval"))
  )

  it.effect("still gives the other provider a small share, to notice when it gets better", () =>
    Effect.gen(function* () {
      const accounts = [account({ connectorAccountId: firstId }), account({ connectorAccountId: secondId })]
      const stats = statsAt(accounts, [0.9, 0.5])
      let tested = 0
      for (let index = 0; index < 1000; index += 1) {
        const decision = yield* planRoute({
          config: config({ optimize: "balanced" }),
          payment: routedPayment,
          accounts,
          stats,
          at: at(1000)
        })
        if (decision.candidates[0].connectorAccountId === secondId) {
          tested += 1
          expect(decision.reason).toBe(
            "Zepay is checking whether it now does better than the one with the best record."
          )
        }
      }
      expect(tested).toBeGreaterThan(5)
      expect(tested).toBeLessThan(60)
    }).pipe(Random.withSeed("balanced-testing-share"))
  )
})

describe("stored decisions", () => {
  it("decodes an attempt routed by a rule before routing became automatic", () => {
    const stored = {
      strategy: "rule",
      ruleId: "rule_ngn_cards",
      reason: "matched rule rule_ngn_cards for NGN cards",
      candidates: [
        {
          connectorAccountId: firstId,
          score: 0.92,
          reason: "Rule \"rule_ngn_cards\" preference, position 1"
        }
      ]
    }

    const decision = Schema.decodeUnknownSync(RoutingDecision)(stored)

    expect(decision.strategy).toBe("rule")
    expect(decision.ruleId).toBe("rule_ngn_cards")
  })

  it("decodes an attempt routed by a fixed split before routing became automatic", () => {
    const stored = {
      strategy: "volume_split",
      reason: "Volume split picked ca_01ARZ3NDEKTSV4RRFFQ69G5FAV for pay_01ARZ3NDEKTSV4RRFFQ69G5FAV (bucket 7 of 10)",
      candidates: [
        {
          connectorAccountId: firstId,
          score: 0.7,
          reason: "Volume split selected bucket 7 of 10"
        }
      ]
    }

    const decision = Schema.decodeUnknownSync(RoutingDecision)(stored)

    expect(decision.strategy).toBe("volume_split")
  })
})
