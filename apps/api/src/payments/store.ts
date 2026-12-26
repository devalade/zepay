import { Schema } from "effect"
import type { ApiKeyMode } from "@zepay/api-spec"
import { PaymentEvent } from "@zepay/domain"
import type { PaymentEvent as PaymentEventType } from "@zepay/domain"

const codecEvent = Schema.toCodecJson(PaymentEvent)

export interface IdempotencyRecord {
  readonly requestHash: string
  readonly status: number
  readonly body: string
  readonly createdAt: string
}

export interface PaymentStore {
  readonly events: (limit?: number) => ReadonlyArray<PaymentEventType>
  readonly appendEvents: (events: ReadonlyArray<PaymentEventType>) => void
  readonly idempotency: (key: string) => IdempotencyRecord | undefined
  readonly saveIdempotency: (key: string, record: IdempotencyRecord) => void
  readonly references: () => ReadonlyArray<AttemptReference>
  readonly putReference: (reference: AttemptReference) => void
  /** The mode of the key that last asked for money, which a later webhook has no key to say. */
  readonly rememberKeyMode: (mode: ApiKeyMode) => void
  /** Null once the receipt is claimed. */
  /** Undefined for a payment made before its mode was kept. */
  readonly keyMode: () => ApiKeyMode | undefined
  readonly claimReceipt: () => { readonly keyMode: ApiKeyMode } | null
  readonly releaseReceipt: () => void
}

type EventRow = Record<string, SqlStorageValue> & {
  readonly event_json: string
}

type IdempotencyRow = Record<string, SqlStorageValue> & {
  readonly request_hash: string
  readonly status_code: number
  readonly response_json: string
  readonly created_at: string
}

export interface AttemptReference {
  readonly attemptId: string
  readonly connectorAccountId: string
  readonly reference: string
}

type ReceiptRow = Record<string, SqlStorageValue> & {
  readonly key_mode: string
  readonly claimed: number
}

type ReferenceRow = Record<string, SqlStorageValue> & {
  readonly attempt_id: string
  readonly connector_account_id: string
  readonly reference: string
}

const decodeEvent = (row: EventRow): PaymentEventType =>
  Schema.decodeUnknownSync(codecEvent)(JSON.parse(row.event_json))

/**
 * The DO's own SQLite is the record of record for one payment: the event log and
 * the idempotency table. `ctx.storage.sql` is synchronous, so nothing here is
 * awaited and a partial write cannot interleave with another command.
 */
export const makeStore = (storage: DurableObjectStorage): PaymentStore => {
  const sql = storage.sql
  sql.exec(`CREATE TABLE IF NOT EXISTS events (sequence INTEGER PRIMARY KEY, event_json TEXT NOT NULL)`)
  sql.exec(
    `CREATE TABLE IF NOT EXISTS idempotency (
       key TEXT PRIMARY KEY,
       request_hash TEXT NOT NULL,
       status_code INTEGER NOT NULL,
       response_json TEXT NOT NULL,
       created_at TEXT NOT NULL
     )`
  )
  sql.exec(
    `CREATE TABLE IF NOT EXISTS attempt_references (
       attempt_id TEXT PRIMARY KEY,
       connector_account_id TEXT NOT NULL,
       reference TEXT NOT NULL
     )`
  )

  sql.exec(
    `CREATE TABLE IF NOT EXISTS receipt (
       id INTEGER PRIMARY KEY CHECK (id = 1),
       key_mode TEXT NOT NULL DEFAULT 'test',
       claimed INTEGER NOT NULL DEFAULT 0
     )`
  )

  return {
    rememberKeyMode: (mode) => {
      sql.exec(
        "INSERT INTO receipt (id, key_mode) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET key_mode = excluded.key_mode",
        mode
      )
    },
    keyMode: () => {
      const row = sql.exec<ReceiptRow>("SELECT key_mode, claimed FROM receipt WHERE id = 1").toArray().at(0)
      if (row === undefined) {
        return undefined
      }
      return row.key_mode === "live" ? "live" : "test"
    },
    claimReceipt: () => {
      sql.exec("INSERT OR IGNORE INTO receipt (id) VALUES (1)")
      const row = sql.exec<ReceiptRow>("SELECT key_mode, claimed FROM receipt WHERE id = 1").one()
      if (row.claimed === 1) {
        return null
      }
      sql.exec("UPDATE receipt SET claimed = 1 WHERE id = 1")
      return { keyMode: row.key_mode === "live" ? "live" : "test" }
    },
    releaseReceipt: () => {
      sql.exec("UPDATE receipt SET claimed = 0 WHERE id = 1")
    },
    events: (limit = 100_000) =>
      sql
        .exec<EventRow>("SELECT event_json FROM events ORDER BY sequence ASC LIMIT ?", limit)
        .toArray()
        .map(decodeEvent),
    appendEvents: (events) => {
      for (const event of events) {
        sql.exec(
          "INSERT OR REPLACE INTO events (sequence, event_json) VALUES (?, ?)",
          event.sequence,
          JSON.stringify(Schema.encodeSync(codecEvent)(event))
        )
      }
    },
    idempotency: (key) => {
      const row = sql
        .exec<IdempotencyRow>("SELECT * FROM idempotency WHERE key = ?", key)
        .toArray()
        .at(0)
      return row === undefined
        ? undefined
        : {
            requestHash: row.request_hash,
            status: row.status_code,
            body: row.response_json,
            createdAt: row.created_at
          }
    },
    saveIdempotency: (key, record) => {
      sql.exec(
        "INSERT OR REPLACE INTO idempotency (key, request_hash, status_code, response_json, created_at) VALUES (?, ?, ?, ?, ?)",
        key,
        record.requestHash,
        record.status,
        record.body,
        record.createdAt
      )
    },
    references: () =>
      sql
        .exec<ReferenceRow>("SELECT * FROM attempt_references")
        .toArray()
        .map((row) => ({
          attemptId: row.attempt_id,
          connectorAccountId: row.connector_account_id,
          reference: row.reference
        })),
    putReference: (reference) => {
      sql.exec(
        "INSERT OR REPLACE INTO attempt_references (attempt_id, connector_account_id, reference) VALUES (?, ?, ?)",
        reference.attemptId,
        reference.connectorAccountId,
        reference.reference
      )
    }
  }
}
