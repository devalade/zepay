import { Schema } from "effect"
import { DeclineCode, Timestamp } from "@zepay/domain"
import { PayoutFailureCode } from "../protocol.ts"

export const OutageWindow = Schema.Struct({
  start: Timestamp,
  end: Timestamp
})

export type OutageWindow = typeof OutageWindow.Type

const nonNegativeInt = Schema.makeFilter((value: number) =>
  value >= 0 ? undefined : "expected a non-negative integer"
)

const probability = Schema.makeFilter((value: number) =>
  value >= 0 && value <= 1 ? undefined : "expected a number between 0 and 1"
)

/**
 * `minMs` to `maxMs`, drawn from the injected `Random` service so a test with a
 * fixed seed sees a fixed delay sequence.
 */
export const LatencyConfig = Schema.Struct({
  minMs: Schema.Int.pipe(Schema.check(nonNegativeInt)),
  maxMs: Schema.Int.pipe(Schema.check(nonNegativeInt))
})

export type LatencyConfig = typeof LatencyConfig.Type

/**
 * `outageWindows` is wall-clock time read from `Clock`, so an outage test pins
 * the clock instead of waiting. `failureRate` is the share of calls that fail
 * with `ConnectorUnavailable` outside any window.
 */
export const ChaosConfig = Schema.Struct({
  failureRate: Schema.Number.pipe(Schema.check(probability)),
  outageWindows: Schema.Array(OutageWindow)
})

export type ChaosConfig = typeof ChaosConfig.Type

export const SimulatorConfig = Schema.Struct({
  webhookSecret: Schema.String.pipe(
    Schema.check(
      Schema.makeFilter((value: string) => (value.length > 0 ? undefined : "expected a non-empty secret"))
    )
  ),
  latency: LatencyConfig,
  chaos: ChaosConfig,
  /**
   * A test account can refuse every payout before accepting it, which is how a
   * failover test makes the first account deterministic without a magic amount.
   */
  payoutRejection: Schema.optionalKey(PayoutFailureCode),
  /** How long an accepted simulated payout stays processing. Defaults to a minute. */
  payoutSettleMs: Schema.optionalKey(Schema.Int.pipe(Schema.check(nonNegativeInt))),
  /**
   * A test account that refuses every authorize with one decline code, or only
   * its first `declineTimes` calls. Recovery tests use the second form to watch
   * a soft decline recover on its planned retry.
   */
  declineCode: Schema.optionalKey(DeclineCode),
  declineTimes: Schema.optionalKey(Schema.Int.pipe(Schema.check(nonNegativeInt))),
  /**
   * The simulator accepts network tokens by default. A test account can turn
   * that off to prove a non-accepting provider never receives one.
   */
  networkTokens: Schema.optionalKey(Schema.Boolean)
})

export type SimulatorConfig = typeof SimulatorConfig.Type

export const simulatorDefaults: SimulatorConfig = {
  webhookSecret: "simulator-not-a-secret",
  latency: { minMs: 0, maxMs: 0 },
  chaos: { failureRate: 0, outageWindows: [] }
}
