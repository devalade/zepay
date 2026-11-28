import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { decodeRoutingConfig, defaultRoutingConfig } from "../../src/routing/config.ts"

describe("RoutingConfig", () => {
  it.effect("fills the documented defaults when the config is empty", () =>
    Effect.gen(function* () {
      const config = yield* decodeRoutingConfig({})

      expect(config.maxAttempts).toBe(3)
      expect(config.timeBudgetMs).toBe(120_000)
      expect(config.rules).toEqual([])
      expect(config.split).toBeUndefined()
      expect(config.bandit).toEqual({
        prior: { alpha: 1, beta: 1 },
        explorationFloor: 0.05,
        decay: 0.999
      })
      expect(config.breaker).toEqual({
        failureThreshold: 5,
        windowMs: 30_000,
        cooldownMs: 30_000
      })
      expect(config).toEqual(defaultRoutingConfig)
    })
  )

  it.effect("decodes a rule with an amount band from its JSON form", () =>
    Effect.gen(function* () {
      const config = yield* decodeRoutingConfig({
        rules: [
          {
            id: "ngn-momo",
            when: {
              currency: "NGN",
              method: "mobile_money",
              country: "NG",
              amount: { minMinor: "1000", maxMinor: "500000" }
            },
            accounts: ["ca_01ARZ3NDEKTSV4RRFFQ69G5FAV"]
          }
        ]
      })

      const [rule] = config.rules
      expect(rule?.id).toBe("ngn-momo")
      expect(rule?.when.amount?.minMinor).toBe(1000n)
      expect(rule?.when.amount?.maxMinor).toBe(500_000n)
    })
  )

  it.effect("rejects an unknown field instead of ignoring it", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(decodeRoutingConfig({ unknownRuleToggle: true }))

      expect(result._tag).toBe("Failure")
      if (result._tag === "Failure") {
        expect(result.failure._tag).toBe("ValidationFailed")
        expect(result.failure.issues.length).toBeGreaterThan(0)
      }
    })
  )

  it.effect("rejects a rule with no accounts, a zero split weight and an impossible risk setting", () =>
    Effect.gen(function* () {
      const cases = [
        { rules: [{ id: "empty", when: {}, accounts: [] }] },
        { split: { weights: [{ connectorAccountId: "ca_01ARZ3NDEKTSV4RRFFQ69G5FAV", weight: 0 }] } },
        { bandit: { explorationFloor: 2 } },
        { maxAttempts: 0 },
        { bandit: { unknownRiskFactor: 1 } },
        {
          rules: [
            {
              id: "leaky",
              when: {},
              accounts: ["ca_01ARZ3NDEKTSV4RRFFQ69G5FAV"],
              unknownField: true
            }
          ]
        }
      ]

      for (const input of cases) {
        const result = yield* Effect.result(decodeRoutingConfig(input))
        expect(result._tag).toBe("Failure")
      }
    })
  )
})
