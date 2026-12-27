import { Effect } from "effect"
import { first, run, runChanges, statement } from "./d1.ts"

export interface SignInLinkRow {
  readonly token_hash: string
  readonly email: string
  readonly created_at: string
  readonly expires_at: string
  readonly used_at: string | null
}

export interface SessionRow {
  readonly token_hash: string
  readonly merchant_id: string
  readonly mode: string
  readonly created_at: string
  readonly last_seen_at: string
  readonly expires_at: string
  readonly confirmed_until: string | null
}

export const insertSignInLink = (
  db: D1Database,
  link: {
    readonly tokenHash: string
    readonly email: string
    readonly at: string
    readonly expiresAt: string
  }
): Effect.Effect<void> =>
  run("sign_in_links.insert", () =>
    statement(
      db,
      "INSERT INTO sign_in_links (token_hash, email, created_at, expires_at, used_at) VALUES (?, ?, ?, ?, NULL)",
      link.tokenHash,
      link.email,
      link.at,
      link.expiresAt
    ).run()
  )

export const findSignInLink = (db: D1Database, tokenHash: string): Effect.Effect<SignInLinkRow | undefined> =>
  first<SignInLinkRow>("sign_in_links.byToken", () =>
    statement(db, "SELECT * FROM sign_in_links WHERE token_hash = ?", tokenHash).all<SignInLinkRow>()
  )

/**
 * Marks the link used, and reports whether this call is the one that did.
 * A second callback with the same token finds `used_at` already set, so the
 * change count is zero and the caller refuses it.
 */
export const claimSignInLink = (db: D1Database, tokenHash: string, at: string): Effect.Effect<number> =>
  runChanges("sign_in_links.claim", () =>
    statement(
      db,
      "UPDATE sign_in_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL",
      at,
      tokenHash
    ).run()
  )

export const insertSession = (
  db: D1Database,
  session: {
    readonly tokenHash: string
    readonly merchantId: string
    readonly mode: "test" | "live"
    readonly at: string
    readonly expiresAt: string
    readonly confirmedUntil: string
  }
): Effect.Effect<void> =>
  run("sessions.insert", () =>
    statement(
      db,
      "INSERT INTO sessions (token_hash, merchant_id, mode, created_at, last_seen_at, expires_at, confirmed_until) VALUES (?, ?, ?, ?, ?, ?, ?)",
      session.tokenHash,
      session.merchantId,
      session.mode,
      session.at,
      session.at,
      session.expiresAt,
      session.confirmedUntil
    ).run()
  )

export const findSession = (db: D1Database, tokenHash: string): Effect.Effect<SessionRow | undefined> =>
  first<SessionRow>("sessions.byToken", () =>
    statement(db, "SELECT * FROM sessions WHERE token_hash = ?", tokenHash).all<SessionRow>()
  )

export const touchSession = (db: D1Database, tokenHash: string, at: string, expiresAt: string): Effect.Effect<void> =>
  run("sessions.touch", () =>
    statement(
      db,
      "UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?",
      at,
      expiresAt,
      tokenHash
    ).run()
  )

export const setSessionMode = (db: D1Database, tokenHash: string, mode: "test" | "live"): Effect.Effect<void> =>
  run("sessions.mode", () =>
    statement(db, "UPDATE sessions SET mode = ? WHERE token_hash = ?", mode, tokenHash).run()
  )

export const saveSessionCode = (
  db: D1Database,
  tokenHash: string,
  codeHash: string,
  expiresAt: string
): Effect.Effect<void> =>
  run("sessions.code", () =>
    statement(
      db,
      "UPDATE sessions SET code_hash = ?, code_expires_at = ?, code_tries = 0 WHERE token_hash = ?",
      codeHash,
      expiresAt,
      tokenHash
    ).run()
  )

/** Counts one try at the session's code, and reports whether there was one left to take. */
export const trySessionCode = (db: D1Database, tokenHash: string, at: string, most: number): Effect.Effect<number> =>
  runChanges("sessions.code_try", () =>
    statement(
      db,
      `UPDATE sessions SET code_tries = code_tries + 1
       WHERE token_hash = ? AND code_hash IS NOT NULL AND code_expires_at > ? AND code_tries < ?`,
      tokenHash,
      at,
      most
    ).run()
  )

/** Uses the code up when it is the right one. */
export const claimSessionCode = (
  db: D1Database,
  tokenHash: string,
  codeHash: string,
  confirmedUntil: string
): Effect.Effect<number> =>
  runChanges("sessions.confirm", () =>
    statement(
      db,
      "UPDATE sessions SET code_hash = NULL, code_expires_at = NULL, confirmed_until = ? WHERE token_hash = ? AND code_hash = ?",
      confirmedUntil,
      tokenHash,
      codeHash
    ).run()
  )

export const deleteSession = (db: D1Database, tokenHash: string): Effect.Effect<void> =>
  run("sessions.delete", () => statement(db, "DELETE FROM sessions WHERE token_hash = ?", tokenHash).run())

/**
 * Counts one request in a fixed window for a bucket. The row is replaced
 * instead of added to when the window has turned over, so the table holds one
 * row per email and per address, never one per request.
 */
export const bumpAuthAttempt = (
  db: D1Database,
  bucket: string,
  windowStart: string
): Effect.Effect<number> =>
  Effect.gen(function* () {
    const row = yield* first<{ count: number }>("auth_rate_limits.bump", () =>
      statement(
        db,
        `INSERT INTO auth_rate_limits (bucket, window_start, count) VALUES (?, ?, 1)
         ON CONFLICT(bucket) DO UPDATE SET
           count = CASE WHEN auth_rate_limits.window_start = excluded.window_start
             THEN auth_rate_limits.count + 1 ELSE 1 END,
           window_start = excluded.window_start
         RETURNING count`,
        bucket,
        windowStart
      ).all<{ count: number }>()
    )
    return row?.count ?? 0
  })
