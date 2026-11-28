import { describe, expect, it } from "@effect/vitest"
import {
  ConnectorDeclined,
  ConnectorTimeout,
  ConnectorUnavailable
} from "@zepay/domain"
import type { RoutingDecision } from "@zepay/domain"
import { nextAttempt } from "../../src/routing/cascade.ts"
import type { CascadeInput, CascadeStep } from "../../src/routing/cascade.ts"
import { config, connectorAccountIdAt } from "./fixtures.ts"

const firstId = connectorAccountIdAt(0)
const secondId = connectorAccountIdAt(1)

const decision: RoutingDecision = {
  strategy: "bandit",
  reason: "test decision",
  candidates: [
    { connectorAccountId: firstId, score: 0.9, reason: "first" },
    { connectorAccountId: secondId, score: 0.5, reason: "second" }
  ]
}

const timeout = new ConnectorTimeout()

const decline = new ConnectorDeclined({
  declineCode: "insufficient_funds",
  rawCode: "51",
  rawMessage: "Insuffisant"
})

const processingError = new ConnectorDeclined({
  declineCode: "processing_error",
  rawCode: "96",
  rawMessage: "System error"
})

const cascade = (options: {
  readonly attempted: CascadeInput["attempted"]
  readonly error: CascadeInput["error"]
  readonly elapsedMs?: number
  readonly config?: CascadeInput["config"]
  readonly plan?: RoutingDecision
}): CascadeStep =>
  nextAttempt({
    decision: options.plan ?? decision,
    attempted: options.attempted,
    error: options.error,
    elapsedMs: options.elapsedMs ?? 0,
    config: options.config ?? config({})
  })

describe("cascade", () => {
  it("moves to the next ranked candidate after a timeout", () => {
    const step = cascade({ attempted: [firstId], error: timeout })

    expect(step).toEqual({
      _tag: "retry",
      candidate: decision.candidates[1],
      attemptNumber: 2
    })
  })

  it("retries a processing_error decline but not an ordinary one", () => {
    expect(cascade({ attempted: [firstId], error: processingError })._tag).toBe("retry")
    expect(cascade({ attempted: [firstId], error: decline })).toEqual({
      _tag: "stop",
      reason: "not_retryable"
    })
  })

  it("never retries an error the taxonomy marks non-retryable", () => {
    const step = cascade({
      attempted: [firstId],
      error: decline,
      elapsedMs: 500_000,
      config: config({ maxAttempts: 1 })
    })

    expect(step).toEqual({ _tag: "stop", reason: "not_retryable" })
  })

  it("stops at maxAttempts before looking at the plan", () => {
    const step = cascade({
      attempted: [firstId, secondId],
      error: timeout,
      config: config({ maxAttempts: 2 })
    })

    expect(step).toEqual({ _tag: "stop", reason: "max_attempts" })
  })

  it("stops when the total time budget is spent", () => {
    const step = cascade({ attempted: [firstId], error: timeout, elapsedMs: 120_000 })

    expect(step).toEqual({ _tag: "stop", reason: "time_budget_exhausted" })
  })

  it("stops when every candidate has been attempted", () => {
    const step = cascade({
      attempted: [firstId, secondId],
      error: timeout,
      config: config({ maxAttempts: 5 })
    })

    expect(step).toEqual({ _tag: "stop", reason: "plan_exhausted" })
  })

  it("skips an account that already failed once", () => {
    const step = cascade({
      attempted: [firstId],
      error: new ConnectorUnavailable({ status: 503 }),
      config: config({ maxAttempts: 5 })
    })

    expect(step).toEqual({
      _tag: "retry",
      candidate: decision.candidates[1],
      attemptNumber: 2
    })
  })
})
