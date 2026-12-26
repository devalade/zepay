import type { Effect } from "effect"
import type { MerchantId } from "@zepay/domain"
import { all, statement } from "./d1.ts"

export interface AccessRow {
  readonly product_id: string
  readonly key: string | null
  readonly name: string
  readonly kind: "purchase" | "subscription"
  readonly since: string
  readonly until: string | null
}

const refunded = `(SELECT COALESCE(SUM(CAST(r.amount_minor AS INTEGER)), 0) FROM refunds r
  WHERE r.intent_id = p.id AND r.merchant_id = p.merchant_id AND r.state = 'succeeded')`

const paidAt = `(SELECT MAX(e.occurred_at) FROM payment_events e
  WHERE e.intent_id = p.id AND e.tag IN ('payment_captured', 'payment_recovered'))`

/**
 * Everything that gives one user access right now. Both kinds start from the
 * user's own payments in one key mode, which `payments_user` indexes. A
 * product can appear more than once.
 */
export const accessRows = (
  db: D1Database,
  input: {
    readonly merchantId: MerchantId
    readonly userId: string
    readonly keyMode: "test" | "live"
    readonly at: string
  }
): Effect.Effect<ReadonlyArray<AccessRow>> =>
  all<AccessRow>("access.byUser", () =>
    statement(
      db,
      `WITH mine AS (
         SELECT id, merchant_id, state, amount_minor, updated_at,
                json_extract(intent_json, '$.metadata.product_id') AS product_id,
                COALESCE(json_extract(intent_json, '$.metadata.subscription_id'), '') AS subscription_id
           FROM payments WHERE merchant_id = ? AND user_id = ? AND key_mode = ?
       ),
       held AS (
         SELECT p.merchant_id AS merchant_id, p.product_id AS product_id, 'purchase' AS kind,
                COALESCE(${paidAt}, p.updated_at) AS since, NULL AS until
           FROM mine p
          WHERE p.state = 'succeeded' AND p.subscription_id = ''
            AND ${refunded} < CAST(p.amount_minor AS INTEGER)
         UNION ALL
         SELECT p.merchant_id, s.product_id, 'subscription', s.created_at,
                CASE s.state WHEN 'past_due' THEN s.grace_ends_at ELSE s.current_period_end END
           FROM mine p CROSS JOIN subscriptions s ON s.first_payment_id = p.id AND +s.merchant_id = p.merchant_id
          WHERE s.state IN ('active', 'canceling', 'past_due')
       )
       SELECT held.product_id AS product_id, products.key AS key, products.name AS name, held.kind AS kind,
              held.since AS since, held.until AS until
         FROM held JOIN products ON products.id = held.product_id AND products.merchant_id = held.merchant_id
        WHERE held.until IS NULL OR held.until > ?
        ORDER BY held.since ASC`,
      input.merchantId,
      input.userId,
      input.keyMode,
      input.at
    ).all<AccessRow>()
  )
