import { Effect } from "effect"
import { isPresent } from "./keys.ts"

const digest = (value: string): Promise<ArrayBuffer> =>
  crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))

// Hashing both sides first gives the comparison fixed-size inputs, so the token
// length cannot be inferred from timing and a missing secret simply never matches.
export const operatorTokenMatches = (
  configured: string | undefined,
  presented: string
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    if (!isPresent(configured)) {
      return false
    }
    const [expected, actual] = yield* Effect.promise(() =>
      Promise.all([digest(configured), digest(presented)])
    )
    return crypto.subtle.timingSafeEqual(expected, actual)
  })
