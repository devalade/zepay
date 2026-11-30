import { Context, Effect } from "effect"
import type { ConnectorError, FraudCheckInput } from "@zepay/domain"

export interface FraudProviderScore {
  readonly score: number
  readonly reasons: ReadonlyArray<string>
}

/**
 * An outside fraud service. It may only answer with a score and reasons, and
 * it may only fail with `ConnectorError`, so a provider outage is never
 * mistaken for a decline or a block.
 */
export interface FraudProviderShape {
  readonly name: string
  readonly score: (input: FraudCheckInput) => Effect.Effect<FraudProviderScore, ConnectorError>
}

export class FraudProvider extends Context.Service<FraudProvider, FraudProviderShape>()(
  "@zepay/connectors/FraudProvider"
) {}

const reviewPrefix = "fraud-review@"
const blockPrefix = "fraud-block@"

const simulatorScore = (input: FraudCheckInput): FraudProviderScore => {
  const email = input.email?.trim().toLowerCase() ?? ""
  if (email.startsWith(blockPrefix)) {
    return { score: 95, reasons: ["The fraud provider blocked this payment."] }
  }
  if (email.startsWith(reviewPrefix)) {
    return { score: 70, reasons: ["The fraud provider asked for a review of this payment."] }
  }
  return { score: 5, reasons: [] }
}

/**
 * The built-in stand-in for a fraud provider, for test keys and the console.
 * Its answer is fixed by the shopper's email, so a test can ask for a review
 * or a block without a network call.
 */
export const makeSimulatorFraudProvider = (): FraudProviderShape => ({
  name: "simulator",
  score: (input) => Effect.succeed(simulatorScore(input))
})
