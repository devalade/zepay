import type { Effect } from "effect"
import { first, run, statement } from "./d1.ts"

export interface OutboxRow {
  readonly id: number
  readonly recipient: string
  readonly subject: string
  readonly body: string
  readonly created_at: string
}

export const insertOutboxMail = (
  db: D1Database,
  mail: {
    readonly to: string
    readonly subject: string
    readonly body: string
    readonly at: string
  }
): Effect.Effect<void> =>
  run("mail_outbox.insert", () =>
    statement(
      db,
      "INSERT INTO mail_outbox (recipient, subject, body, created_at) VALUES (?, ?, ?, ?)",
      mail.to,
      mail.subject,
      mail.body,
      mail.at
    ).run()
  )

export const lastOutboxMail = (db: D1Database): Effect.Effect<OutboxRow | undefined> =>
  first<OutboxRow>("mail_outbox.last", () =>
    statement(db, "SELECT * FROM mail_outbox ORDER BY id DESC LIMIT 1").all<OutboxRow>()
  )
