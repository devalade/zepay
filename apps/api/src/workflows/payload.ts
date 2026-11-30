import { Schema } from "effect"
import { PaymentId, ReconciliationRunId, SubscriptionId } from "@zepay/domain"

/**
 * What a workflow run is told to do. The three flows share one binding, so the
 * payload carries the kind and the whole discrimination is one union.
 *
 * `captureAt` is a plain ISO string, not a `Timestamp`, because the payload
 * crosses the JSON boundary in both directions and a decoded `DateTime` would
 * serialize as an object the receiving side cannot read back.
 */
export const FlowParams = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("delayed_capture"),
    paymentId: PaymentId,
    captureAt: Schema.String
  }),
  Schema.Struct({
    kind: Schema.Literal("auto_void"),
    windowMs: Schema.optionalKey(Schema.Int)
  }),
  Schema.Struct({
    kind: Schema.Literal("refund_sync"),
    rounds: Schema.optionalKey(Schema.Int),
    intervalSeconds: Schema.optionalKey(Schema.Int)
  }),
  Schema.Struct({
    kind: Schema.Literal("subscription_renewal"),
    subscriptionId: SubscriptionId,
    dueAt: Schema.String
  }),
  Schema.Struct({
    kind: Schema.Literal("payment_recovery"),
    paymentId: PaymentId
  }),
  Schema.Struct({
    kind: Schema.Literal("reconciliation"),
    runId: ReconciliationRunId
  })
])

export type FlowParams = typeof FlowParams.Type
