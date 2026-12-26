import { Effect } from "effect"

/**
 * A failure of the storage layer itself. It is a defect, not a domain error:
 * the ADR 0002 union has no tag for "D1 said no", and turning it into a public
 * error would tell a merchant that their request was wrong. The HTTP edge turns
 * every defect into `internal_error` with a trace id and logs the cause.
 */
export class DatabaseFailure extends Error {
  override readonly name = "DatabaseFailure"
  readonly label: string
  readonly detail: unknown

  constructor(label: string, detail: unknown) {
    super(`D1 operation failed: ${label}: ${detail instanceof Error ? detail.message : String(detail)}`)
    this.label = label
    this.detail = detail
  }
}

export const statement = (
  db: D1Database,
  sql: string,
  ...params: ReadonlyArray<unknown>
): D1PreparedStatement => db.prepare(sql).bind(...params)

export const all = <A>(label: string, query: () => D1Result<A> | Promise<D1Result<A>>): Effect.Effect<ReadonlyArray<A>> =>
  Effect.tryPromise({
    try: async () => (await query()).results,
    catch: (cause) => new DatabaseFailure(label, cause)
  }).pipe(Effect.orDie)

export const first = <A>(
  label: string,
  query: () => D1Result<A> | Promise<D1Result<A>>
): Effect.Effect<A | undefined> =>
  Effect.tryPromise({
    try: async () => (await query()).results.at(0),
    catch: (cause) => new DatabaseFailure(label, cause)
  }).pipe(Effect.orDie)

export const run = (
  label: string,
  query: () => D1Result | ReadonlyArray<D1Result> | Promise<D1Result> | Promise<ReadonlyArray<D1Result>>
): Effect.Effect<void> =>
  Effect.tryPromise({
    try: async () => {
      await query()
    },
    catch: (cause) => new DatabaseFailure(label, cause)
  }).pipe(Effect.orDie)

/** A write whose `ON CONFLICT DO NOTHING` decides whether it is the one that landed. */
export const runChanges = (label: string, query: () => D1Result | Promise<D1Result>): Effect.Effect<number> =>
  Effect.tryPromise({
    try: async () => (await query()).meta.changes,
    catch: (cause) => new DatabaseFailure(label, cause)
  }).pipe(Effect.orDie)

/** The same helper under the name the idempotency claim uses. */
export const changes = runChanges

// Not LIKE: D1 refuses a LIKE pattern over 50 bytes, which an email or an id
// with its prefix can pass. Both ignore the case of ASCII letters only.
export const contains = (column: string): string => `instr(lower(${column}), lower(?)) > 0`
