import type { Option } from "effect"
import { Clock, DateTime, Effect, Schema } from "effect"
import { Timestamp } from "@zepay/domain"
import type { PaymentEvent } from "@zepay/domain"
import { post } from "@zepay/core"
import type { Payment } from "@zepay/core"
import { insertEntries } from "../db/ledger.ts"
import { projectEvent, projectPayment, projectRefund } from "../db/payments.ts"
import { projectReferences } from "../webhooks/references.ts"
import { enqueueDeliveries } from "../webhooks/outbound.ts"
import { enqueueReceipt } from "../receipts/enqueue.ts"
import { reportCause } from "../telemetry/errors.ts"
import { readPaymentRecords } from "../telemetry/payments.ts"
import type { PaymentDeps } from "./deps.ts"

const project = (deps: PaymentDeps, after: Payment, events: ReadonlyArray<PaymentEvent>): Effect.Effect<void> =>
  Effect.gen(function* () {
    const merchantId = after.intent.merchantId
    for (const event of events) {
      yield* insertEntries(deps.db, post(event, after), Schema.encodeSync(Timestamp)(event.occurredAt))
      yield* projectEvent(deps.db, merchantId, event)
    }
    yield* projectPayment(deps.db, after.intent, deps.store.keyMode())
    for (const refund of after.refunds) {
      yield* projectRefund(deps.db, merchantId, refund)
    }
    yield* projectReferences(
      deps.db,
      merchantId,
      after.intent.id,
      deps.store.references(),
      Schema.encodeSync(Timestamp)(after.intent.updatedAt)
    )
    yield* enqueueDeliveries(deps, after.intent, events)
    yield* enqueueReceipt(deps.webhooksOut, after.intent, events)
  }).pipe(
    // The DO's own storage is the record of record. D1 holds the read models
    // that list and filter payments, and a projection failure must not turn a
    // committed payment into a 500: it is logged and the next write repairs it.
    Effect.catchCause((cause) =>
      Effect.andThen(
        Effect.logError(`payment projection failed: ${String(cause)}`),
        Effect.sync(() => reportCause(deps.report, "payment", cause))
      )
    )
  )

/**
 * Appends the events to the payment's own log, then refreshes the D1 read
 * models. The append is the commit point; `before` is the state this event
 * moved from.
 */
export const commit = (
  deps: PaymentDeps,
  before: Option.Option<Payment>,
  after: Payment,
  events: ReadonlyArray<PaymentEvent>
): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* Effect.sync(() => deps.store.appendEvents(events))
    yield* project(deps, after, events)
    const now = yield* Clock.currentTimeMillis
    deps.report(() =>
      Effect.runPromise(
        readPaymentRecords(deps.db, before, after, events, {
          mode: deps.store.keyMode() ?? "test",
          country: deps.store.country(),
          durationMs: Math.max(0, now - DateTime.toEpochMillis(after.intent.createdAt))
        })
      )
    )
  })
