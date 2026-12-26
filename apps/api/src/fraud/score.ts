import { Effect, Option } from "effect"
import { combineFraudScores, fraudCheck } from "@zepay/core"
import type { FraudPast } from "@zepay/core"
import type { FraudProviderShape } from "@zepay/connectors"
import type {
  FraudCheck,
  FraudCheckInput,
  FraudHistory,
  FraudRules,
  FraudSource,
  Timestamp
} from "@zepay/domain"

export const fraudProviderTimeoutMs = 2000

/** Blocks whatever the score was, with the reason first. */
export const blockedBy = (check: FraudCheck, reason: string): FraudCheck => ({
  ...check,
  score: 100,
  decision: "block",
  source: "builtin",
  reasons: [reason, ...check.reasons]
})

/**
 * Runs the built-in rules and, when there is one, asks the provider once. A provider that fails or
 * times out changes nothing except the recorded source: its outage must never
 * block a payment the built-in rules would have allowed.
 */
export const scoreFraud = (
  input: FraudCheckInput,
  rules: FraudRules,
  history: FraudHistory,
  past: FraudPast,
  provider: FraudProviderShape | undefined,
  at: Timestamp,
  timeoutMs: number = fraudProviderTimeoutMs
): Effect.Effect<FraudCheck> =>
  Effect.gen(function* () {
    const builtIn = fraudCheck(input, rules, history, past)
    if (provider === undefined) {
      return { ...builtIn, source: "builtin" as const, checkedAt: at }
    }
    const outcome = yield* Effect.result(
      provider.score(input).pipe(Effect.timeoutOption(timeoutMs))
    )
    const answered =
      outcome._tag === "Success" && Option.isSome(outcome.success) ? outcome.success.value : undefined
    const combined = combineFraudScores(builtIn, answered, rules)
    const source: FraudSource =
      answered === undefined
        ? "provider_failed"
        : answered.score > builtIn.score
          ? "provider"
          : "builtin"
    return { ...combined, source, checkedAt: at }
  })
