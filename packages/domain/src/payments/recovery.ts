import { Schema } from "effect"
import { DeclineCode } from "../errors/connector.ts"
import { ConnectorAccountId } from "../ids.ts"
import { Timestamp } from "../time.ts"

export const RecoveryTry = Schema.Struct({
  at: Timestamp,
  connectorAccountId: Schema.optionalKey(ConnectorAccountId),
  declineCode: Schema.optionalKey(DeclineCode)
})

export type RecoveryTry = typeof RecoveryTry.Type

export const recoveryStopReasons = ["recovered", "failed", "canceled"] as const

export const RecoveryStopReason = Schema.Literals(recoveryStopReasons)

export type RecoveryStopReason = typeof RecoveryStopReason.Type

/**
 * The fixed plan that recovers a soft-declined off-session payment. It lives on
 * the intent so a merchant can read every try and the next one, and so a
 * workflow that wakes late still knows where it is in the plan.
 */
export const Recovery = Schema.Struct({
  startedAt: Timestamp,
  nextTryAt: Schema.optionalKey(Timestamp),
  tries: Schema.Array(RecoveryTry),
  stopReason: Schema.optionalKey(RecoveryStopReason)
})

export type Recovery = typeof Recovery.Type
