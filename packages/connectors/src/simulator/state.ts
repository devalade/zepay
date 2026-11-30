import { Option } from "effect"
import type { Money, NextAction } from "@zepay/domain"
import type { ConnectorReference, ConnectorSyncStatus, PayoutFailureCode, RefundSyncStatus } from "../protocol.ts"

export interface PendingAction {
  readonly nextAction: NextAction
  readonly idempotencyKey: string
}

export interface SimulatedPayment {
  readonly authorized: Money
  readonly captured: Money
  readonly refunded: Money
  readonly pendingAction: Option.Option<PendingAction>
  readonly canceled: boolean
  readonly createdAtMillis: number
}

/**
 * A real PSP learns the cardholder's answer from the issuer. The sandbox has no
 * issuer and no call that reports the answer, so a caller that reaches for the
 * hold it left behind has come back from the challenge, and that return is the
 * only completion signal there is.
 */
export const challengeCompleted = (payment: SimulatedPayment): SimulatedPayment =>
  Option.isNone(payment.pendingAction) ? payment : { ...payment, pendingAction: Option.none() }

export const statusOf = (payment: SimulatedPayment): ConnectorSyncStatus => {
  if (payment.canceled) {
    return { _tag: "canceled", rawStatus: "canceled" }
  }
  if (Option.isSome(payment.pendingAction)) {
    return {
      _tag: "requires_action",
      nextAction: payment.pendingAction.value.nextAction,
      rawStatus: "requires_action"
    }
  }
  const authorized = payment.authorized.amount
  const captured = payment.captured.amount
  if (captured > 0n && captured < authorized) {
    return {
      _tag: "partially_captured",
      authorizedAmount: payment.authorized,
      capturedAmount: payment.captured,
      rawStatus: "partially_captured"
    }
  }
  if (captured >= authorized) {
    return { _tag: "captured", amount: payment.captured, rawStatus: "captured" }
  }
  return { _tag: "authorized", amount: payment.authorized, rawStatus: "authorized" }
}

/**
 * The verdict instant is fixed when the refund is recorded, so reading twice
 * at the same clock time gives the same answer and only the clock settles it.
 */
export interface SimulatedRefund {
  readonly paymentReference: ConnectorReference
  readonly amount: Money
  readonly settleAtMillis: number
  readonly createdAtMillis: number
}

export const refundStatusOf = (refund: SimulatedRefund, nowMillis: number): RefundSyncStatus =>
  nowMillis < refund.settleAtMillis
    ? { _tag: "pending", rawStatus: "pending" }
    : { _tag: "succeeded", amount: refund.amount, rawStatus: "succeeded" }

export interface SimulatedPayout {
  readonly reference: ConnectorReference
  readonly amount: Money
  readonly code: Option.Option<PayoutFailureCode>
  readonly settleAtMillis: number
  readonly createdAtMillis: number
}

/** A payout settles by the clock, so a test advances time instead of waiting. */
export const payoutStatusOf = (
  payout: SimulatedPayout,
  nowMillis: number
): { readonly _tag: "accepted" } | { readonly _tag: "succeeded" } | { readonly _tag: "failed" } => {
  if (Option.isSome(payout.code)) {
    return { _tag: "failed" }
  }
  return nowMillis < payout.settleAtMillis ? { _tag: "accepted" } : { _tag: "succeeded" }
}
