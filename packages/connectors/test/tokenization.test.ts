import { it, expect } from "@effect/vitest"
import { Effect, Random } from "effect"
import { makeMoney } from "@zepay/domain"
import { makeSimulatorTokenizationProvider } from "../src/tokenization/index.ts"

const provider = makeSimulatorTokenizationProvider()

const card = {
  number: "4242424242424242",
  expMonth: 12,
  expYear: 2030,
  last4: "4242"
}

it.effect("issues a stable network token for one card", () =>
  Effect.gen(function* () {
    const first = yield* provider.provision(card)
    const second = yield* provider.provision(card)

    expect(first.tokenRef.startsWith("nt_")).toBe(true)
    expect(first.networkToken).toHaveLength(16)
    expect(first.networkToken).not.toBe(card.number)
    expect(first.last4).toBe("4242")
    expect(first.expiry).toEqual({ month: 12, year: 2030 })
    expect(second.tokenRef).toBe(first.tokenRef)
    expect(second.networkToken).toBe(first.networkToken)
  })
)

it.effect("issues a fresh cryptogram for every use", () =>
  Effect.gen(function* () {
    const first = yield* provider.cryptogram("nt_abc", makeMoney(1000n, "NGN"))
    const second = yield* provider.cryptogram("nt_abc", makeMoney(1000n, "NGN"))

    expect(first.cryptogram).not.toBe(second.cryptogram)
    expect(first.eci).toBe("05")
  }).pipe(Random.withSeed("cryptogram-per-use"))
)

it.effect("reports the lifecycle a test writes into the reference", () =>
  Effect.gen(function* () {
    expect(yield* provider.status("nt_abc")).toBe("active")
    expect(yield* provider.status("nt_suspended_abc")).toBe("suspended")
    expect(yield* provider.status("nt_deleted_abc")).toBe("deleted")
  })
)

it.effect("keeps the token when a card is reissued", () =>
  Effect.gen(function* () {
    const refreshed = yield* provider.refresh("nt_abc", {
      ...card,
      expMonth: 3,
      expYear: 2031,
      last4: "1111"
    })

    expect(refreshed).toEqual({ last4: "1111", expiry: { month: 3, year: 2031 } })
  })
)
