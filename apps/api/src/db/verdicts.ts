import { Effect } from "effect"
import { fraudVelocityKeys, noFraudPast } from "@zepay/core"
import type { FraudPast } from "@zepay/core"
import type { FraudCheckInput, PaymentIntent } from "@zepay/domain"
import { fraudInputOf } from "../fraud/input.ts"
import { all, first, run, statement } from "./d1.ts"

export type SellerVerdict = "fraud" | "refused" | "approved"

export type Dispute = "open" | "lost"

export interface Traces {
  readonly card: string | undefined
  readonly cardToken: string | undefined
  readonly phone: string | undefined
  readonly email: string | undefined
}

/** What would show that the same person pays again, written the same way each time. */
export const tracesOf = (input: FraudCheckInput, card: string | undefined): Traces => {
  const values = new Map(fraudVelocityKeys(input).map(({ dimension, value }) => [dimension, value]))
  return { card, cardToken: input.cardToken, phone: values.get("phone"), email: values.get("email") }
}

export interface VerdictTarget {
  readonly intent: PaymentIntent
  readonly mode: "test" | "live"
  readonly card: string | undefined
  readonly at: string
}

const upsert = (
  db: D1Database,
  { intent, mode, card, at }: VerdictTarget,
  columns: { readonly seller?: SellerVerdict | null; readonly dispute?: Dispute | null; readonly dispute_fraud?: 0 | 1 }
): Effect.Effect<void> => {
  const traces = tracesOf(fraudInputOf(intent, undefined), card)
  const set = Object.keys(columns).map((name) => `${name} = excluded.${name}`)
  // A repeated request may bring an old answer again. It never undoes a fraud mark.
  const review = columns.seller === "approved" || columns.seller === "refused"
  return run("payment_verdicts.upsert", () =>
    statement(
      db,
      `INSERT INTO payment_verdicts
        (payment_id, merchant_id, mode, card, card_token, phone, email, currency, amount_minor, updated_at, seller, dispute, dispute_fraud)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (payment_id) DO UPDATE SET ${[...set, "updated_at = excluded.updated_at"].join(", ")}${review ? " WHERE COALESCE(payment_verdicts.seller, '') <> 'fraud'" : ""}`,
      intent.id,
      intent.merchantId,
      mode,
      traces.card ?? null,
      traces.cardToken ?? null,
      traces.phone ?? null,
      traces.email ?? null,
      intent.amount.currency,
      Number(intent.amount.amount),
      at,
      columns.seller ?? null,
      columns.dispute ?? null,
      columns.dispute_fraud ?? 0
    ).run()
  )
}

export const saveSellerVerdict = (
  db: D1Database,
  target: VerdictTarget,
  seller: SellerVerdict | undefined
): Effect.Effect<void> => upsert(db, target, { seller: seller ?? null })

export const saveDispute = (
  db: D1Database,
  target: VerdictTarget,
  dispute: Dispute | undefined,
  fraud: boolean
): Effect.Effect<void> => upsert(db, target, { dispute: dispute ?? null, dispute_fraud: fraud ? 1 : 0 })

interface PastRow {
  readonly fraud: number | null
  readonly disputed: number | null
  readonly refused: number | null
  readonly approved: number | null
}

const isFraud = "(COALESCE(seller, '') = 'fraud' OR (dispute IS NOT NULL AND dispute_fraud = 1))"

/** Reads each trace through its own index: a seller's list can grow long. */
const sameShopper = `payment_id IN (
  SELECT payment_id FROM payment_verdicts WHERE merchant_id = ?1 AND mode = ?2 AND card = ?3
  UNION SELECT payment_id FROM payment_verdicts WHERE merchant_id = ?1 AND mode = ?2 AND card_token = ?4
  UNION SELECT payment_id FROM payment_verdicts WHERE merchant_id = ?1 AND mode = ?2 AND phone = ?5
  UNION SELECT payment_id FROM payment_verdicts WHERE merchant_id = ?1 AND mode = ?2 AND email = ?6
)`

export const fraudPastOf = (
  db: D1Database,
  merchantId: string,
  mode: "test" | "live",
  input: FraudCheckInput,
  card: string | undefined
): Effect.Effect<FraudPast> =>
  Effect.gen(function* () {
    const traces = tracesOf(input, card)
    if (Object.values(traces).every((value) => value === undefined)) {
      return noFraudPast
    }
    const row = yield* first<PastRow>("payment_verdicts.past", () =>
      statement(
        db,
        `SELECT
           SUM(${isFraud}) AS fraud,
           SUM(dispute IS NOT NULL AND NOT ${isFraud}) AS disputed,
           SUM(COALESCE(seller, '') = 'refused') AS refused,
           MAX(CASE WHEN seller = 'approved' AND currency = ?7 AND (card = ?3 OR card_token = ?4 OR phone = ?5) THEN amount_minor END) AS approved
         FROM payment_verdicts WHERE ${sameShopper}`,
        merchantId,
        mode,
        traces.card ?? null,
        traces.cardToken ?? null,
        traces.phone ?? null,
        traces.email ?? null,
        input.amount.currency
      ).all<PastRow>()
    )
    const tokens =
      traces.card === undefined
        ? []
        : yield* all<{ readonly card_token: string }>("payment_verdicts.tokens", () =>
            statement(
              db,
              "SELECT DISTINCT card_token FROM payment_verdicts WHERE merchant_id = ? AND mode = ? AND card = ? AND card_token IS NOT NULL",
              merchantId,
              mode,
              traces.card
            ).all<{ readonly card_token: string }>()
          )
    const approved = row?.approved ?? undefined
    return {
      fraud: row?.fraud ?? 0,
      disputed: row?.disputed ?? 0,
      refused: row?.refused ?? 0,
      approvedAmount: approved === undefined ? undefined : BigInt(Math.trunc(approved)),
      cardTokens: tokens.map((token) => token.card_token)
    }
  })
