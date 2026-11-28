import { describe, expect, it } from "@effect/vitest"
import { decodeRoutingConfig, nextAttempt, planRoute } from "@zepay/core"
import { Effect } from "effect"
import { account, at, payment } from "./fixtures.ts"

describe("package entry point", () => {
  it.effect("plans a route through the public surface", () =>
    Effect.gen(function* () {
      const config = yield* decodeRoutingConfig({})

      expect(typeof nextAttempt).toBe("function")

      const decision = yield* planRoute({
        config,
        payment: payment(),
        accounts: [account()],
        stats: [],
        at: at(0)
      })

      expect(decision.strategy).toBe("only_eligible")
      expect(decision.candidates).toHaveLength(1)
    })
  )
})
