import type { ApiKeyMode, ConnectorAccount as WireConnectorAccount, ConnectorName } from "@zepay/api-spec"
import type { ConnectorAccountId, FeeSchedule, MerchantId } from "@zepay/domain"
import { FeeSchedule as FeeScheduleSchema, Timestamp as TimestampSchema } from "@zepay/domain"
import { ConnectorCapabilities } from "@zepay/connectors"
import { Effect, Schema } from "effect"
import { all, first, run, statement } from "./d1.ts"

export interface ConnectorAccountRow {
  readonly id: ConnectorAccountId
  readonly merchant_id: MerchantId
  readonly mode: ApiKeyMode
  readonly connector: ConnectorName
  readonly label: string | null
  readonly status: "enabled" | "disabled"
  readonly credentials_sealed: string
  readonly credentials_key_version: number
  readonly capabilities_json: string
  readonly fee_schedule_json: string | null
  readonly created_at: string
  readonly updated_at: string
}

const decodeTimestamp = Schema.decodeUnknownSync(TimestampSchema)

export const feeScheduleOf = (row: ConnectorAccountRow): FeeSchedule | undefined => {
  if (row.fee_schedule_json === null) {
    return undefined
  }
  return Schema.decodeUnknownSync(Schema.fromJsonString(FeeScheduleSchema))(row.fee_schedule_json)
}

export const encodeFeeSchedule = (schedule: FeeSchedule): string =>
  JSON.stringify(Schema.encodeSync(FeeScheduleSchema)(schedule))

export const encodeCapabilities = (capabilities: ConnectorCapabilities): string =>
  JSON.stringify(Schema.encodeSync(ConnectorCapabilities)(capabilities))

export const toWireAccount = (row: ConnectorAccountRow): WireConnectorAccount => {
  const base: WireConnectorAccount = {
    id: row.id,
    connector: row.connector,
    mode: row.mode,
    status: row.status,
    createdAt: decodeTimestamp(row.created_at),
    updatedAt: decodeTimestamp(row.updated_at)
  }
  const withLabel = row.label === null ? base : { ...base, label: row.label }
  const schedule = feeScheduleOf(row)
  return schedule === undefined ? withLabel : { ...withLabel, feeSchedule: schedule }
}

export const listAccounts = (
  db: D1Database,
  merchantId: MerchantId,
  mode: ApiKeyMode,
  limit: number
): Effect.Effect<ReadonlyArray<ConnectorAccountRow>> =>
  all<ConnectorAccountRow>("connector_accounts.list", () =>
    statement(
      db,
      "SELECT * FROM connector_accounts WHERE merchant_id = ? AND mode = ? ORDER BY created_at DESC, id DESC LIMIT ?",
      merchantId,
      mode,
      limit
    ).all<ConnectorAccountRow>()
  )

export const enabledAccounts = (
  db: D1Database,
  merchantId: MerchantId,
  mode: ApiKeyMode
): Effect.Effect<ReadonlyArray<ConnectorAccountRow>> =>
  all<ConnectorAccountRow>("connector_accounts.enabled", () =>
    statement(
      db,
      "SELECT * FROM connector_accounts WHERE merchant_id = ? AND mode = ? AND status = 'enabled' ORDER BY created_at",
      merchantId,
      mode
    ).all<ConnectorAccountRow>()
  )

export const accountById = (
  db: D1Database,
  merchantId: MerchantId,
  id: ConnectorAccountId
): Effect.Effect<ConnectorAccountRow | undefined> =>
  first<ConnectorAccountRow>("connector_accounts.byId", () =>
    statement(
      db,
      "SELECT * FROM connector_accounts WHERE id = ? AND merchant_id = ?",
      id,
      merchantId
    ).all<ConnectorAccountRow>()
  )

/** A PSP webhook names only the account it was configured with, not the merchant. */
export const accountByAnyId = (
  db: D1Database,
  id: ConnectorAccountId
): Effect.Effect<ConnectorAccountRow | undefined> =>
  first<ConnectorAccountRow>("connector_accounts.byAnyId", () =>
    statement(db, "SELECT * FROM connector_accounts WHERE id = ?", id).all<ConnectorAccountRow>()
  )

/** False, and nothing saved, when any merchant already has an account with this id. */
export const insertAccount = (db: D1Database, row: ConnectorAccountRow): Effect.Effect<boolean> =>
  all<{ readonly id: string }>("connector_accounts.insert", () =>
    statement(
      db,
      `INSERT INTO connector_accounts
        (id, merchant_id, mode, connector, label, status, credentials_sealed, credentials_key_version, capabilities_json, fee_schedule_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
      row.id,
      row.merchant_id,
      row.mode,
      row.connector,
      row.label,
      row.status,
      row.credentials_sealed,
      row.credentials_key_version,
      row.capabilities_json,
      row.fee_schedule_json,
      row.created_at,
      row.updated_at
    ).all<{ readonly id: string }>()
  ).pipe(Effect.map((inserted) => inserted.length > 0))

export const updateAccount = (
  db: D1Database,
  row: ConnectorAccountRow
): Effect.Effect<void> =>
  run("connector_accounts.update", () =>
    statement(
      db,
      `UPDATE connector_accounts
       SET label = ?, status = ?, credentials_sealed = ?, credentials_key_version = ?, capabilities_json = ?, fee_schedule_json = ?, updated_at = ?
       WHERE id = ? AND merchant_id = ?`,
      row.label,
      row.status,
      row.credentials_sealed,
      row.credentials_key_version,
      row.capabilities_json,
      row.fee_schedule_json,
      row.updated_at,
      row.id,
      row.merchant_id
    ).run()
  )

// Every place that remembers an account took part in money moving. `payments`
// and `payouts` keep all their attempts in their JSON, and the column on
// `payments` only the last one.
const usedByMoney = `
  EXISTS (SELECT 1 FROM payment_references r WHERE r.connector_account_id = a.id)
  OR EXISTS (SELECT 1 FROM refund_references r WHERE r.connector_account_id = a.id)
  OR EXISTS (SELECT 1 FROM payout_references r WHERE r.connector_account_id = a.id)
  OR EXISTS (SELECT 1 FROM payments p WHERE p.merchant_id = a.merchant_id AND instr(p.intent_json, a.id) > 0)
  OR EXISTS (SELECT 1 FROM payouts o WHERE o.merchant_id = a.merchant_id AND instr(o.payout_json, a.id) > 0)`

/** False, and nothing deleted, when money ever went through the account. */
export const deleteUnusedAccount = (
  db: D1Database,
  merchantId: MerchantId,
  id: ConnectorAccountId
): Effect.Effect<boolean> =>
  all<{ readonly id: string }>("connector_accounts.delete", () =>
    statement(
      db,
      `DELETE FROM connector_accounts AS a
       WHERE a.id = ? AND a.merchant_id = ? AND NOT (${usedByMoney})
       RETURNING id`,
      id,
      merchantId
    ).all<{ readonly id: string }>()
  ).pipe(
    Effect.tap((deleted) => (deleted.length === 0 ? Effect.void : forgetReconciliation(db, id))),
    Effect.map((deleted) => deleted.length > 0)
  )

// The daily check also runs for an account nothing went through; its runs would
// point at an account that is gone.
const forgetReconciliation = (db: D1Database, id: ConnectorAccountId): Effect.Effect<void> =>
  run("connector_accounts.forgetReconciliation", () =>
    db.batch([
      statement(db, "DELETE FROM reconciliation_mismatches WHERE connector_account_id = ?", id),
      statement(db, "DELETE FROM reconciliation_runs WHERE connector_account_id = ?", id)
    ])
  )
