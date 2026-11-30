import { Schema } from "effect"
import { ConnectorAccountId } from "../ids.ts"
import { Money } from "../money.ts"

// "rule" and "volume_split" stay decodable for attempts stored before routing
// became automatic. New decisions never use them.
export const routingStrategies = ["only_eligible", "rule", "volume_split", "bandit", "balanced"] as const

export const RoutingStrategy = Schema.Literals(routingStrategies)

export type RoutingStrategy = typeof RoutingStrategy.Type

export const RoutingCandidate = Schema.Struct({
  connectorAccountId: ConnectorAccountId,
  score: Schema.Finite,
  expectedFee: Schema.optionalKey(Money),
  reason: Schema.String
})

export type RoutingCandidate = typeof RoutingCandidate.Type

export const RoutingDecision = Schema.Struct({
  strategy: RoutingStrategy,
  /** Only on attempts routed by a merchant rule, which no longer exists. */
  ruleId: Schema.optionalKey(Schema.String),
  reason: Schema.String,
  candidates: Schema.NonEmptyArray(RoutingCandidate)
})

export type RoutingDecision = typeof RoutingDecision.Type
