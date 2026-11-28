import { describe, expect, it } from "@effect/vitest"
import {
  ConnectorAuthFailed,
  ConnectorDeclined,
  ConnectorInvalidRequest,
  ConnectorRateLimited,
  ConnectorTimeout,
  ConnectorUnavailable,
  ConnectorUnexpectedResponse
} from "@zepay/domain"
import type { ConnectorError } from "@zepay/domain"
import { Schema } from "effect"
import {
  BreakerSettings,
  admitBreakerProbe,
  breakerAllowsAttempt,
  breakerStatus,
  closedBreaker,
  recordBreakerOutcome
} from "../../src/routing/breaker.ts"
import type { AttemptOutcome, BreakerState } from "../../src/routing/breaker.ts"
import { at } from "./fixtures.ts"

const settings = Schema.decodeSync(BreakerSettings)({
  failureThreshold: 3,
  windowMs: 60_000,
  cooldownMs: 30_000
})

const failed = (error: ConnectorError): AttemptOutcome => ({ _tag: "failed", error })

const succeeded: AttemptOutcome = { _tag: "succeeded" }

const timeout = new ConnectorTimeout()

const decline = new ConnectorDeclined({
  declineCode: "insufficient_funds",
  rawCode: "51",
  rawMessage: "Insuffisant"
})

const repeatFailure = (
  state: BreakerState,
  count: number,
  error: ConnectorError,
  startMillis: number
): BreakerState => {
  let next = state
  for (let index = 0; index < count; index += 1) {
    next = recordBreakerOutcome(next, failed(error), at(startMillis + index * 1000), settings)
  }
  return next
}

describe("circuit breaker", () => {
  it("opens on the third consecutive availability failure inside the window", () => {
    const afterTwo = repeatFailure(closedBreaker, 2, timeout, 0)
    expect(afterTwo._tag).toBe("closed")

    const afterThree = recordBreakerOutcome(afterTwo, failed(timeout), at(2000), settings)

    expect(afterThree._tag).toBe("open")
  })

  it("forgets failures that fall outside the window", () => {
    const stale = repeatFailure(closedBreaker, 2, timeout, 0)

    const later = recordBreakerOutcome(stale, failed(timeout), at(120_000), settings)

    expect(later).toEqual({ _tag: "closed", failures: [at(120_000)] })
  })

  it("stays open until the cooldown elapses, then admits a single probe", () => {
    const open: BreakerState = { _tag: "open", openedAt: at(10_000) }

    expect(breakerStatus(open, at(39_000), settings)).toBe("open")
    expect(breakerAllowsAttempt(open, at(39_000), settings)).toBe(false)

    expect(breakerStatus(open, at(40_000), settings)).toBe("half_open")
    expect(breakerAllowsAttempt(open, at(40_000), settings)).toBe(true)

    const admitted = admitBreakerProbe(open, at(40_000), settings)
    expect(admitted._tag).toBe("half_open")
    expect(breakerAllowsAttempt(admitted, at(40_000), settings)).toBe(false)
  })

  it("reopens when the probe fails and restarts the cooldown", () => {
    const probing = admitBreakerProbe({ _tag: "open", openedAt: at(10_000) }, at(40_000), settings)

    const reopened = recordBreakerOutcome(probing, failed(timeout), at(41_000), settings)

    expect(reopened).toEqual({ _tag: "open", openedAt: at(41_000) })
    expect(breakerAllowsAttempt(reopened, at(70_000), settings)).toBe(false)
    expect(breakerAllowsAttempt(reopened, at(71_000), settings)).toBe(true)
  })

  it("closes on a successful probe and clears the failure history", () => {
    const probing = admitBreakerProbe({ _tag: "open", openedAt: at(10_000) }, at(40_000), settings)

    const closed = recordBreakerOutcome(probing, succeeded, at(41_000), settings)

    expect(closed).toEqual(closedBreaker)
  })

  it("never opens on declines, however many arrive", () => {
    const declined = repeatFailure(closedBreaker, 20, decline, 0)

    expect(declined).toEqual(closedBreaker)
  })

  it("leaves the failure history alone when a decline follows two timeouts", () => {
    const afterTwo = repeatFailure(closedBreaker, 2, timeout, 0)

    const declined = recordBreakerOutcome(afterTwo, failed(decline), at(2000), settings)

    expect(declined).toEqual({ _tag: "closed", failures: [at(0), at(1000)] })
  })

  it("returns a declined probe to open with the original openedAt", () => {
    const opened = repeatFailure(closedBreaker, 3, new ConnectorUnavailable({ status: 503 }), 0)
    expect(opened).toEqual({ _tag: "open", openedAt: at(2000) })

    const probing = admitBreakerProbe(opened, at(32_000), settings)
    expect(probing).toEqual({ _tag: "half_open", openedAt: at(2000) })

    const declined = recordBreakerOutcome(probing, failed(decline), at(32_500), settings)

    expect(declined).toEqual({ _tag: "open", openedAt: at(2000) })
  })

  it("keeps admitting one probe at a time after a declined probe", () => {
    const opened = repeatFailure(closedBreaker, 3, new ConnectorUnavailable({ status: 503 }), 0)

    expect(breakerAllowsAttempt(opened, at(31_999), settings)).toBe(false)

    let state = opened
    for (let round = 0; round < 5; round += 1) {
      const probeAt = 32_000 + round * 1000
      expect(breakerAllowsAttempt(state, at(probeAt), settings)).toBe(true)
      const probing = admitBreakerProbe(state, at(probeAt), settings)
      expect(probing._tag).toBe("half_open")
      expect(breakerAllowsAttempt(probing, at(probeAt), settings)).toBe(false)
      expect(admitBreakerProbe(probing, at(probeAt), settings)).toEqual(probing)
      state = recordBreakerOutcome(probing, failed(decline), at(probeAt), settings)
      expect(state).toEqual({ _tag: "open", openedAt: at(2000) })
    }
  })

  it("treats only timeouts and unavailable responses as breaker failures", () => {
    const cases: ReadonlyArray<readonly [ConnectorError, boolean]> = [
      [new ConnectorTimeout(), true],
      [new ConnectorUnavailable({ status: 503 }), true],
      [decline, false],
      [new ConnectorRateLimited({ retryAfterMs: 1000 }), false],
      [new ConnectorAuthFailed(), false],
      [new ConnectorInvalidRequest({}), false],
      [new ConnectorUnexpectedResponse({ status: 500, bodySnippet: "<html>" }), false]
    ]

    for (const [error, opens] of cases) {
      const state = repeatFailure(closedBreaker, 3, error, 0)
      expect(state._tag, error._tag).toBe(opens ? "open" : "closed")
    }
  })
})
