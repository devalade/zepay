import { Effect } from "effect"
import type { WebhookEvent } from "@zepay/connectors"
import type { MerchantId, PaymentId } from "@zepay/domain"
import { first, run, statement } from "../db/d1.ts"
import type { AttemptReference } from "../payments/store.ts"

export interface PaymentReferenceLink {
  readonly payment_id: string
  readonly merchant_id: string
}

const refundReferencePrefix = "refund:"

const refundIdOfAttempt = (attemptId: string): string | undefined =>
  attemptId.startsWith(refundReferencePrefix) ? attemptId.slice(refundReferencePrefix.length) : undefined

/**
 * A webhook arrives knowing only the PSP reference and the account that sent
 * it, so the reference each attempt stored in its payment's DO is projected into
 * D1, which is the only store a webhook consumer can query by reference.
 *
 * A refund's reference is stored under the same attempt key the refund call
 * used, so it lands in its own table and reconciliation can ask a provider about
 * that refund without reading the payment's Durable Object.
 */
export const projectReferences = (
  db: D1Database,
  merchantId: MerchantId,
  paymentId: PaymentId,
  references: ReadonlyArray<AttemptReference>,
  at: string
): Effect.Effect<void> =>
  Effect.forEach(
    references,
    (entry) => {
      const refundId = refundIdOfAttempt(entry.attemptId)
      if (refundId !== undefined) {
        return run("refund_references.upsert", () =>
          statement(
            db,
            `INSERT INTO refund_references (connector_account_id, reference, refund_id, payment_id, merchant_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT (connector_account_id, reference) DO UPDATE SET refund_id = excluded.refund_id`,
            entry.connectorAccountId,
            entry.reference,
            refundId,
            paymentId,
            merchantId,
            at
          ).run()
        )
      }
      return run("payment_references.upsert", () =>
        statement(
          db,
          `INSERT INTO payment_references (connector_account_id, reference, payment_id, merchant_id, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (connector_account_id, reference) DO UPDATE SET payment_id = excluded.payment_id`,
          entry.connectorAccountId,
          entry.reference,
          paymentId,
          merchantId,
          at
        ).run()
      )
    },
    { discard: true }
  )

export const paymentReferenceOf = (
  db: D1Database,
  connectorAccountId: string,
  reference: string
): Effect.Effect<PaymentReferenceLink | undefined> =>
  first<PaymentReferenceLink>("payment_references.byReference", () =>
    statement(
      db,
      "SELECT payment_id, merchant_id FROM payment_references WHERE connector_account_id = ? AND reference = ?",
      connectorAccountId,
      reference
    ).all<PaymentReferenceLink>()
  )

/**
 * A provider may name the payment by the attempt id it was given and later by
 * its own handle (KkiaPay's transaction id). The event carries both, so the
 * payment is found under either one.
 */
export const paymentLinkOfEvent = (
  db: D1Database,
  connectorAccountId: string,
  event: WebhookEvent
): Effect.Effect<PaymentReferenceLink | undefined> =>
  Effect.gen(function* () {
    const reference = event._tag === "payment" ? event.reference : event.paymentReference
    const direct = yield* paymentReferenceOf(db, connectorAccountId, reference)
    if (direct !== undefined || event._tag !== "payment" || event.providerReference === undefined) {
      return direct
    }
    return yield* paymentReferenceOf(db, connectorAccountId, event.providerReference)
  })
