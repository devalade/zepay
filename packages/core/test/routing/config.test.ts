import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { banditSettings, decodeRoutingConfig, defaultRoutingConfig } from "../../src/routing/config.ts"

describe("RoutingConfig", () => {
  it.effect("fills the documented defaults when the config is empty", () =>
    Effect.gen(function* () {
      const config = yield* decodeRoutingConfig({})

      expect(config.optimize).toBe("approval")
      expect(config.maxAttempts).toBe(3)
      expect(config.timeBudgetMs).toBe(120_000)
      expect(config.breaker).toEqual({
        failureThreshold: 5,
        windowMs: 30_000,
        cooldownMs: 30_000
      })
      expect(config).toEqual(defaultRoutingConfig)
    })
  )

  it("keeps learning settings fixed instead of merchant-configurable", () => {
    expect(banditSettings).toEqual({
      prior: { alpha: 1, beta: 1 },
      explorationFloor: 0.05,
      decay: 0.999
    })
  })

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

  it.effect("rejects rules, splits and learning settings that are no longer merchant settings", () =>
    Effect.gen(function* () {
      const cases = [
        { rules: [] },
        { split: { weights: [{ connectorAccountId: "ca_01ARZ3NDEKTSV4RRFFQ69G5FAV", weight: 1 }] } },
        { bandit: { explorationFloor: 0.05 } },
        { maxAttempts: 0 },
        { optimize: "cheapest" }
      ]

      for (const input of cases) {
        const result = yield* Effect.result(decodeRoutingConfig(input))
        expect(result._tag).toBe("Failure")
      }
    })
  )
})
