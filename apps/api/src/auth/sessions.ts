import { Effect, Schema } from "effect"
import type { SessionIdentity } from "@zepay/api-spec"
import type { MerchantId } from "@zepay/domain"
import { MerchantId as MerchantIdSchema } from "@zepay/domain"
import { hashApiKey } from "./keys.ts"
import type { MerchantKey } from "./keys.ts"
import { hasLiveSecretKey } from "../db/merchants.ts"
import { deleteSession, findSession, insertSession, touchSession } from "../db/sessions.ts"

export { sessionCookieName } from "@zepay/api-spec"

export const linkLifetimeMs = 15 * 60 * 1000

export const sessionLifetimeMs = 30 * 24 * 60 * 60 * 1000

/** How long a sign-in by email, or a code from an email, stands for reading that email again. */
export const confirmedForMs = 15 * 60 * 1000

export const expiresAtOf = (at: string, lifetimeMs: number): string =>
  new Date(Date.parse(at) + lifetimeMs).toISOString()

export const randomToken = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

export interface SessionToken {
  readonly token: string
  readonly expiresAt: string
}

export const createSession = (
  db: D1Database,
  merchantId: MerchantId,
  mode: "test" | "live",
  at: string
): Effect.Effect<SessionToken> =>
  Effect.gen(function* () {
    const token = randomToken()
    const expiresAt = expiresAtOf(at, sessionLifetimeMs)
    yield* insertSession(db, {
      tokenHash: yield* hashApiKey(token),
      merchantId,
      mode,
      at,
      expiresAt,
      confirmedUntil: expiresAtOf(at, confirmedForMs)
    })
    return { token, expiresAt }
  })

export interface SignedIn extends MerchantKey {
  readonly session: SessionIdentity
}

/**
 * Reads the session behind a cookie, slides its 30-day window on every use and
 * refuses a row whose time has run out.
 */
export const sessionMerchant = (db: D1Database, token: string, at: string): Effect.Effect<SignedIn | undefined> =>
  Effect.gen(function* () {
    if (token.length === 0) {
      return undefined
    }
    const tokenHash = yield* hashApiKey(token)
    const row = yield* findSession(db, tokenHash)
    if (row === undefined || Date.parse(row.expires_at) <= Date.parse(at)) {
      return undefined
    }
    const merchantId = yield* Schema.decodeUnknownEffect(MerchantIdSchema)(row.merchant_id).pipe(
      Effect.catch(() => Effect.succeed(undefined))
    )
    if (merchantId === undefined) {
      return undefined
    }
    yield* touchSession(db, tokenHash, at, expiresAtOf(at, sessionLifetimeMs))
    return {
      merchantId,
      // Live ends for a signed-in browser the moment the seller has no live key.
      mode: row.mode === "live" && (yield* hasLiveSecretKey(db, merchantId)) ? "live" : "test",
      session: { tokenHash, confirmed: row.confirmed_until !== null && Date.parse(row.confirmed_until) > Date.parse(at) }
    }
  })

export const revokeSession = (db: D1Database, token: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (token.length === 0) {
      return
    }
    yield* deleteSession(db, yield* hashApiKey(token))
  })
