import { Schema } from "effect"
import { ConnectorAccountId, PaymentId, RefundId } from "./ids.ts"
import {
  ReconciliationMismatchId as ReconciliationMismatchIdSchema,
  ReconciliationRunId as ReconciliationRunIdSchema
} from "./ids.ts"
import { CurrencyCode } from "./money.ts"
import { Timestamp } from "./time.ts"

export const mismatchKinds = [
  "status_differs",
  "amount_differs",
  "fee_differs",
  "missing_at_provider",
  "missing_in_zepay"
] as const

export const MismatchKind = Schema.Literals(mismatchKinds)

export type MismatchKind = typeof MismatchKind.Type

export const mismatchStates = ["open", "resolved"] as const

export const MismatchState = Schema.Literals(mismatchStates)

export type MismatchState = typeof MismatchState.Type

export const reconciliationRunStates = ["pending", "running", "completed", "failed"] as const

export const ReconciliationRunState = Schema.Literals(reconciliationRunStates)

export type ReconciliationRunState = typeof ReconciliationRunState.Type

export const reconciliationSubjects = ["payin", "payout", "refund"] as const

export const ReconciliationSubject = Schema.Literals(reconciliationSubjects)

export type ReconciliationSubject = typeof ReconciliationSubject.Type

/**
 * One side of a mismatch, flattened to what can be compared and shown. The
 * provider's history has no currency for every channel, which is why it is
 * optional here instead of a `Money`.
 */
export const MismatchSide = Schema.Struct({
  status: Schema.optionalKey(Schema.String),
  amountMinor: Schema.optionalKey(Schema.BigIntFromString),
  currency: Schema.optionalKey(CurrencyCode),
  feeMinor: Schema.optionalKey(Schema.BigIntFromString)
})

export type MismatchSide = typeof MismatchSide.Type

export const ReconciliationRun = Schema.Struct({
  id: ReconciliationRunIdSchema,
  connectorAccountId: ConnectorAccountId,
  day: Schema.String,
  state: ReconciliationRunState,
  checked: Schema.Int,
  matched: Schema.Int,
  mismatches: Schema.Int,
  startedAt: Timestamp,
  finishedAt: Schema.optionalKey(Timestamp)
})

export type ReconciliationRun = typeof ReconciliationRun.Type

export const ReconciliationMismatch = Schema.Struct({
  id: ReconciliationMismatchIdSchema,
  runId: ReconciliationRunIdSchema,
  connectorAccountId: ConnectorAccountId,
  day: Schema.String,
  kind: MismatchKind,
  subject: ReconciliationSubject,
  reference: Schema.String,
  paymentId: Schema.optionalKey(PaymentId),
  refundId: Schema.optionalKey(RefundId),
  zepay: MismatchSide,
  provider: MismatchSide,
  state: MismatchState,
  note: Schema.optionalKey(Schema.String),
  resolvedBy: Schema.optionalKey(Schema.String),
  resolvedAt: Schema.optionalKey(Timestamp),
  createdAt: Timestamp
})

export type ReconciliationMismatch = typeof ReconciliationMismatch.Type
