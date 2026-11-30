import { Schema } from "effect"

export const paymentStates = [
  "requires_payment_method",
  "requires_confirmation",
  "processing",
  "requires_action",
  "requires_capture",
  "partially_captured",
  "recovering",
  "succeeded",
  "failed",
  "canceled"
] as const

export const PaymentState = Schema.Literals(paymentStates)

export type PaymentState = typeof PaymentState.Type

export const captureModes = ["automatic", "manual"] as const

export const CaptureMode = Schema.Literals(captureModes)

export type CaptureMode = typeof CaptureMode.Type

export const refundStates = ["pending", "succeeded", "failed"] as const

export const RefundState = Schema.Literals(refundStates)

export type RefundState = typeof RefundState.Type

export const attemptResults = [
  "pending",
  "authorized",
  "captured",
  "declined",
  "failed",
  "canceled"
] as const

export const AttemptResult = Schema.Literals(attemptResults)

export type AttemptResult = typeof AttemptResult.Type
