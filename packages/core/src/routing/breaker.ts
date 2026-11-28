import { ConnectorError as ConnectorErrorSchema, Timestamp } from "@zepay/domain"
import type { ConnectorError } from "@zepay/domain"
import { DateTime, Effect, Schema } from "effect"

export const BreakerSettings = Schema.Struct({
  failureThreshold: Schema.Int.check(Schema.isGreaterThan(0)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(5))
  ),
  windowMs: Schema.Int.check(Schema.isGreaterThan(0)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(30_000))
  ),
  cooldownMs: Schema.Int.check(Schema.isGreaterThan(0)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(30_000))
  )
})

export type BreakerSettings = typeof BreakerSettings.Type

export const BreakerState = Schema.Union([
  Schema.TaggedStruct("closed", { failures: Schema.Array(Timestamp) }),
  Schema.TaggedStruct("open", { openedAt: Timestamp }),
  Schema.TaggedStruct("half_open", { openedAt: Timestamp })
])

export type BreakerState = typeof BreakerState.Type

export const breakerPhases = ["closed", "open", "half_open"] as const

export const BreakerPhase = Schema.Literals(breakerPhases)

export type BreakerPhase = typeof BreakerPhase.Type

export const AttemptOutcome = Schema.Union([
  Schema.TaggedStruct("succeeded", {}),
  Schema.TaggedStruct("failed", { error: ConnectorErrorSchema })
])

export type AttemptOutcome = typeof AttemptOutcome.Type

export const closedBreaker: BreakerState = { _tag: "closed", failures: [] }

const elapsedMs = (from: Timestamp, to: Timestamp): number =>
  DateTime.toEpochMillis(to) - DateTime.toEpochMillis(from)

const cooldownElapsed = (
  openedAt: Timestamp,
  at: Timestamp,
  settings: BreakerSettings
): boolean => elapsedMs(openedAt, at) >= settings.cooldownMs

export const breakerStatus = (
  state: BreakerState,
  at: Timestamp,
  settings: BreakerSettings
): BreakerPhase => {
  switch (state._tag) {
    case "closed":
      return "closed"
    case "half_open":
      return "half_open"
    case "open":
      return cooldownElapsed(state.openedAt, at, settings) ? "half_open" : "open"
  }
}

export const breakerAllowsAttempt = (
  state: BreakerState,
  at: Timestamp,
  settings: BreakerSettings
): boolean => {
  switch (state._tag) {
    case "closed":
      return true
    case "open":
      return cooldownElapsed(state.openedAt, at, settings)
    case "half_open":
      return false
  }
}

export const admitBreakerProbe = (
  state: BreakerState,
  at: Timestamp,
  settings: BreakerSettings
): BreakerState => {
  switch (state._tag) {
    case "closed":
      return state
    case "half_open":
      return state
    case "open":
      return cooldownElapsed(state.openedAt, at, settings)
        ? { _tag: "half_open", openedAt: state.openedAt }
        : state
  }
}

// Only availability failures say something about the account itself. A
// decline, an auth error or a malformed request is about this payment.
const opensBreaker = (error: ConnectorError): boolean => {
  switch (error._tag) {
    case "ConnectorTimeout":
    case "ConnectorUnavailable":
      return true
    case "ConnectorDeclined":
    case "ConnectorRateLimited":
    case "ConnectorAuthFailed":
    case "ConnectorInvalidRequest":
    case "ConnectorUnexpectedResponse":
      return false
  }
}

// The probe is the only attempt a half-open breaker admits, so every probe
// failure exits the probe state. An availability failure restarts the cooldown.
// Any other error says nothing about the account, so the original openedAt
// stands and the next probe is admitted as soon as it had been due.
const exitProbe = (
  state: Extract<BreakerState, { _tag: "half_open" }>,
  error: ConnectorError,
  at: Timestamp
): BreakerState => ({
  _tag: "open",
  openedAt: opensBreaker(error) ? at : state.openedAt
})

export const recordBreakerOutcome = (
  state: BreakerState,
  outcome: AttemptOutcome,
  at: Timestamp,
  settings: BreakerSettings
): BreakerState => {
  if (outcome._tag === "succeeded") {
    return closedBreaker
  }
  if (state._tag === "half_open") {
    return exitProbe(state, outcome.error, at)
  }
  if (!opensBreaker(outcome.error)) {
    return state
  }
  const recent =
    state._tag === "closed"
      ? state.failures.filter((failure) => elapsedMs(failure, at) <= settings.windowMs)
      : []
  const failures = [...recent, at]
  return failures.length >= settings.failureThreshold
    ? { _tag: "open", openedAt: at }
    : { _tag: "closed", failures }
}
