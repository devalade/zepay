import { Schema } from "effect"
import { ApiKeyMode } from "@zepay/api-spec"
import type { Payout, PayoutEvent } from "@zepay/domain"
import { Payout as PayoutSchema, PayoutEvent as PayoutEventSchema } from "@zepay/domain"

const codecEvent = Schema.toCodecJson(PayoutEventSchema)

export interface PayoutIdempotencyRecord {
  readonly requestHash: string
  readonly status: number
  readonly body: string
  readonly createdAt: string
}

export interface PayoutStore {
  readonly events: () => ReadonlyArray<PayoutEvent>
  readonly appendEvents: (events: ReadonlyArray<PayoutEvent>) => void
  readonly idempotency: (key: string) => PayoutIdempotencyRecord | undefined
  readonly saveIdempotency: (key: string, record: PayoutIdempotencyRecord) => void
  readonly references: () => ReadonlyArray<PayoutReference>
  readonly keyMode: () => ApiKeyMode
  readonly rememberKeyMode: (mode: ApiKeyMode) => void
  readonly putReference: (reference: PayoutReference) => void
}

type EventRow = Record<string, SqlStorageValue> & {
  readonly event_json: string
}

type FactsRow = Record<string, SqlStorageValue> & {
  readonly key_mode: string
}

type IdempotencyRow = Record<string, SqlStorageValue> & {
  readonly request_hash: string
  readonly status_code: number
  readonly response_json: string
  readonly created_at: string
}

export interface PayoutReference {
  readonly attemptId: string
  readonly connectorAccountId: string
  readonly reference: string
}

type ReferenceRow = Record<string, SqlStorageValue> & {
  readonly attempt_id: string
  readonly connector_account_id: string
  readonly reference: string
}

const decodeEvent = (row: EventRow): PayoutEvent =>
  Schema.decodeUnknownSync(codecEvent)(JSON.parse(row.event_json))

export const makePayoutStore = (storage: DurableObjectStorage): PayoutStore => {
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
  sql.exec(`CREATE TABLE IF NOT EXISTS facts (id INTEGER PRIMARY KEY CHECK (id = 1), key_mode TEXT NOT NULL)`)

  return {
    keyMode: () =>
      sql.exec<FactsRow>("SELECT key_mode FROM facts WHERE id = 1").toArray().at(0)?.key_mode === "live" ? "live" : "test",
    rememberKeyMode: (mode) => {
      sql.exec("INSERT OR REPLACE INTO facts (id, key_mode) VALUES (1, ?)", mode)
    },
    events: () =>
      sql
        .exec<EventRow>("SELECT event_json FROM events ORDER BY sequence ASC LIMIT ?", 100_000)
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

export const encodePayout = (payout: Payout): string =>
  JSON.stringify(Schema.encodeSync(PayoutSchema)(payout))

const stamp = {
  idempotencyKey: Schema.String,
  requestHash: Schema.String,
  now: Schema.String
} as const

export const PayoutDoCommandSchema = Schema.Union([
  Schema.TaggedStruct("create", {
    payoutId: Schema.String,
    merchantId: Schema.String,
    request: Schema.String,
    keyMode: Schema.optionalKey(ApiKeyMode),
    ...stamp
  }),
  Schema.TaggedStruct("get", { payoutId: Schema.String }),
  Schema.TaggedStruct("sync", {
    payoutId: Schema.String,
    ...stamp
  })
])

export type PayoutDoCommand = typeof PayoutDoCommandSchema.Type

export interface PayoutStub {
  execute(command: string): Promise<string>
}
