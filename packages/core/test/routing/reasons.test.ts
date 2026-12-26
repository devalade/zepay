import { describe, expect, it } from "@effect/vitest"
import { Effect, Random } from "effect"
import { planRoute, retryReason, routingKeyOf } from "../../src/routing/index.ts"
import { account, at, config, connectorAccountIdAt, country, payment } from "./fixtures.ts"

const firstId = connectorAccountIdAt(0)
const secondId = connectorAccountIdAt(1)

const two = [account({ connectorAccountId: firstId }), account({ connectorAccountId: secondId })]

describe("routing reasons", () => {
  it.effect("names the payment in plain words when there is only one provider", () =>
    Effect.gen(function* () {
      const facts = payment({
        amount: { currency: "XOF", amount: 5000n },
        method: { _tag: "bank_transfer" },
        country: country("BJ")
      })
      const decision = yield* planRoute({
        config: config({}),
        payment: facts,
        accounts: [account({ countries: [country("BJ")] })],
        stats: [],
        at: at(1000)
      })

      expect(decision.reason).toBe("The only provider you have on for bank transfers in XOF from Benin.")
      expect(decision.candidates[0].reason).toBe("No payments like this yet, so it gets a small share to learn from")
    })
  )

  it.effect("says how often each approved, and never names an account or a statistic", () =>
    Effect.gen(function* () {
      const facts = payment()
      const decision = yield* planRoute({
        config: config({}),
        payment: facts,
        accounts: two,
        stats: [{ key: routingKeyOf(facts, firstId), stats: { alpha: 95, beta: 7 } }],
        at: at(1000)
      })
      const reasons = [decision.reason, ...decision.candidates.map((candidate) => candidate.reason)]

      expect(reasons).toContain("94% of recent payments approved")
      expect(reasons.join(" ")).not.toMatch(/ca_|alpha|beta|sample|eligible|exploration/iu)
    }).pipe(Random.withSeed("plain-reasons"))
  )

  it("says why a later provider got the payment", () => {
    expect(retryReason("no_answer", 1)).toBe("Tried after the first provider did not answer.")
    expect(retryReason("refused", 1, "payout")).toBe("Tried after the first provider refused the payout.")
    expect(retryReason("failed", 2)).toBe("Tried after the provider before it could not take the payment.")
  })
})
