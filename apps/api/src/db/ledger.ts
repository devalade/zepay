import { Effect, Schema } from "effect"
import type { LedgerAccount, LedgerEntry } from "@zepay/core"
import type { MerchantId } from "@zepay/domain"
import { Money as MoneySchema } from "@zepay/domain"
import { all, run, statement } from "./d1.ts"

const encodeMoney = Schema.encodeSync(MoneySchema)

export const insertEntries = (
  db: D1Database,
  entries: ReadonlyArray<LedgerEntry>,
  at: string
): Effect.Effect<void> => {
  if (entries.length === 0) {
    return Effect.void
  }
  const statements = entries.map((entry) => {
    const money = encodeMoney(entry.money)
    return statement(
      db,
      `INSERT INTO ledger_entries (event_id, intent_id, merchant_id, account, direction, amount_minor, currency, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.eventId,
      entry.intentId,
      entry.merchantId,
      entry.account,
      entry.direction,
      money.amount,
      money.currency,
      at
    )
  })
  return run("ledger_entries.insert", () => db.batch([...statements]))
}

interface NetRow {
  readonly net: string
}

export const netMinor = (
  db: D1Database,
  merchantId: MerchantId,
  account: LedgerAccount,
  currency: string
): Effect.Effect<bigint> =>
  Effect.gen(function* () {
    const rows = yield* all<NetRow>("ledger_entries.net", () =>
      statement(
        db,
        `SELECT CAST(COALESCE(SUM(CASE WHEN direction = 'credit' THEN CAST(amount_minor AS INTEGER) ELSE -CAST(amount_minor AS INTEGER) END), 0) AS TEXT) AS net
         FROM ledger_entries WHERE merchant_id = ? AND account = ? AND currency = ?`,
        merchantId,
        account,
        currency
      ).all<NetRow>()
    )
    const row = rows.at(0)
    return row === undefined ? 0n : BigInt(row.net)
  })

export const balanceOf = (
  db: D1Database,
  merchantId: MerchantId,
  account: LedgerAccount,
  currency: string
): Effect.Effect<{ readonly currency: typeof MoneySchema.Type["currency"]; readonly amount: bigint }> =>
  Effect.gen(function* () {
    const net = yield* netMinor(db, merchantId, account, currency)
    return yield* Schema.decodeUnknownEffect(MoneySchema)({ currency, amount: net.toString() }).pipe(
      Effect.orDie
    )
  })

interface TotalsRow {
  readonly account: string
  readonly currency: string
  readonly net: string
}

export const totalsByAccount = (
  db: D1Database,
  merchantId: MerchantId
): Effect.Effect<ReadonlyArray<{ readonly account: string; readonly currency: string; readonly netMinor: bigint }>> =>
  Effect.gen(function* () {
    const rows = yield* all<TotalsRow>("ledger_entries.totals", () =>
      statement(
        db,
        `SELECT account, currency,
                CAST(SUM(CASE WHEN direction = 'credit' THEN CAST(amount_minor AS INTEGER) ELSE -CAST(amount_minor AS INTEGER) END) AS TEXT) AS net
         FROM ledger_entries WHERE merchant_id = ? GROUP BY account, currency ORDER BY account, currency`,
        merchantId
      ).all<TotalsRow>()
    )
    return rows.map((row) => ({ account: row.account, currency: row.currency, netMinor: BigInt(row.net) }))
  })
