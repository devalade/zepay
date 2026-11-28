import { RoutingCandidate as RoutingCandidateSchema, isRetryable } from "@zepay/domain"
import type { ConnectorAccountId, ConnectorError, RoutingDecision } from "@zepay/domain"
import { Schema } from "effect"
import type { RoutingConfig } from "./config.ts"

export const cascadeStops = [
  "not_retryable",
  "max_attempts",
  "time_budget_exhausted",
  "plan_exhausted"
] as const

export const CascadeStop = Schema.Literals(cascadeStops)

export type CascadeStop = typeof CascadeStop.Type

export const CascadeStep = Schema.Union([
  Schema.TaggedStruct("retry", {
    candidate: RoutingCandidateSchema,
    attemptNumber: Schema.Int.check(Schema.isGreaterThan(1))
  }),
  Schema.TaggedStruct("stop", { reason: CascadeStop })
])

export type CascadeStep = typeof CascadeStep.Type

export interface CascadeInput {
  readonly decision: RoutingDecision
  readonly attempted: readonly [ConnectorAccountId, ...Array<ConnectorAccountId>]
  readonly error: ConnectorError
  readonly elapsedMs: number
  readonly config: RoutingConfig
}

const stop = (reason: CascadeStop): CascadeStep => ({ _tag: "stop", reason })

export const nextAttempt = (input: CascadeInput): CascadeStep => {
  if (!isRetryable(input.error)) {
    return stop("not_retryable")
  }
  if (input.attempted.length >= input.config.maxAttempts) {
    return stop("max_attempts")
  }
  if (input.elapsedMs >= input.config.timeBudgetMs) {
    return stop("time_budget_exhausted")
  }
  const attempted = new Set<ConnectorAccountId>(input.attempted)
  const candidate = input.decision.candidates.find(
    (entry) => !attempted.has(entry.connectorAccountId)
  )
  if (candidate === undefined) {
    return stop("plan_exhausted")
  }
  return { _tag: "retry", candidate, attemptNumber: input.attempted.length + 1 }
}
