import { Effect } from "effect"
import type { CardTries } from "@zepay/core"
import type { MerchantId, PaymentId } from "@zepay/domain"
import { first, run, statement } from "./d1.ts"

export interface CardTry {
  readonly paymentId: PaymentId
  readonly merchantId: MerchantId
  readonly method: "card" | "mobile_money"
  readonly card: string | undefined
  readonly address: string | undefined
}

export const insertCardTry = (db: D1Database, entry: CardTry, at: string): Effect.Effect<void> =>
  run("card_tries.insert", () =>
    statement(
      db,
      `INSERT INTO card_tries (payment_id, merchant_id, method, card, address, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (payment_id) DO NOTHING`,
      entry.paymentId,
      entry.merchantId,
      entry.method,
      entry.card ?? null,
      entry.address ?? null,
      at
    ).run()
  )

interface CountsRow {
  readonly card_unpaid: number
  readonly address_unpaid: number
  readonly address_paid: number
  readonly seller_declined: number
  readonly seller_paid: number
}

/**
 * The seller's other tries by the same method since `since`. A decline that arrives by
 * webhook leaves its attempt pending on a failed payment. A payment Zepay
 * blocked itself has no attempt, and a provider outage is a failed one, so
 * neither counts.
 */
export const cardTriesSince = (db: D1Database, entry: CardTry, since: string): Effect.Effect<CardTries> =>
  first<CountsRow>("card_tries.count", () =>
    statement(
      db,
      `WITH tries AS (
         SELECT t.card, t.address, CASE
           WHEN p.state = 'failed' AND json_extract(p.intent_json, '$.attempts[#-1].result') IN ('declined', 'pending') THEN 'declined'
           WHEN p.state IN ('processing', 'requires_action') THEN 'open'
           WHEN p.state IN ('succeeded', 'requires_capture', 'partially_captured') THEN 'paid'
         END AS outcome
         FROM card_tries t JOIN payments p ON p.id = t.payment_id
         WHERE t.merchant_id = ? AND t.method = ? AND t.created_at > ? AND t.payment_id <> ?
       )
       SELECT
         COUNT(CASE WHEN card = ? AND outcome IN ('declined', 'open') THEN 1 END) AS card_unpaid,
         COUNT(CASE WHEN address = ? AND outcome IN ('declined', 'open') THEN 1 END) AS address_unpaid,
         COUNT(CASE WHEN address = ? AND outcome = 'paid' THEN 1 END) AS address_paid,
         COUNT(CASE WHEN outcome = 'declined' THEN 1 END) AS seller_declined,
         COUNT(CASE WHEN outcome = 'paid' THEN 1 END) AS seller_paid
       FROM tries`,
      entry.merchantId,
      entry.method,
      since,
      entry.paymentId,
      entry.card ?? null,
      entry.address ?? null,
      entry.address ?? null
    ).all<CountsRow>()
  ).pipe(
    Effect.map((row) => ({
      card: { unpaid: row?.card_unpaid ?? 0 },
      address: { unpaid: row?.address_unpaid ?? 0, paid: row?.address_paid ?? 0 },
      seller: { declined: row?.seller_declined ?? 0, paid: row?.seller_paid ?? 0 }
    }))
  )
