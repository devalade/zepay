import { Effect } from "effect"
import type { WebhookEvent } from "@zepay/connectors"
import type { MerchantId, PaymentId } from "@zepay/domain"
import { first, run, statement } from "../db/d1.ts"
import type { AttemptReference } from "../payments/store.ts"

export interface PaymentReferenceLink {
  readonly payment_id: string
  readonly merchant_id: string
}

/**
 * A webhook arrives knowing only the PSP reference and the account that sent
 * it, so the reference each attempt stored in its payment's DO is projected into
 * D1, which is the only store a webhook consumer can query by reference.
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
    (entry) =>
      run("payment_references.upsert", () =>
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
      ),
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
