import { Effect } from "effect"
import { CurrentKeyMode, CurrentSession } from "@zepay/api-spec"
import type { SessionIdentity } from "@zepay/api-spec"
import { ConfirmationCodeInvalid, ConfirmationRequired } from "@zepay/domain"
import { claimSessionCode, saveSessionCode, trySessionCode } from "../db/sessions.ts"
import { hashApiKey } from "./keys.ts"
import { confirmedForMs, expiresAtOf } from "./sessions.ts"

export const codeLifetimeMs = 10 * 60 * 1000

/** With a million codes and a few codes a day, guessing goes nowhere. */
export const codeTries = 5

const codeSpace = 1_000_000
// The largest multiple of the code space that fits, so no code is likelier than another.
const fairBelow = Math.floor(2 ** 32 / codeSpace) * codeSpace

const randomCode = (): string => {
  const [drawn = fairBelow] = crypto.getRandomValues(new Uint32Array(1))
  return drawn < fairBelow ? String(drawn % codeSpace).padStart(6, "0") : randomCode()
}

const codeHashOf = (session: SessionIdentity, code: string): Effect.Effect<string> =>
  hashApiKey(`${session.tokenHash}:${code}`)

/** Makes a new code for this browser. The one before it stops working. */
export const newCode = (db: D1Database, session: SessionIdentity, at: string): Effect.Effect<string> =>
  Effect.gen(function* () {
    const code = randomCode()
    yield* saveSessionCode(db, session.tokenHash, yield* codeHashOf(session, code), expiresAtOf(at, codeLifetimeMs))
    return code
  })

export const confirmWithCode = (
  db: D1Database,
  session: SessionIdentity,
  code: string,
  at: string
): Effect.Effect<void, ConfirmationCodeInvalid> =>
  Effect.gen(function* () {
    // The try is counted before the code is compared, so parallel guesses all count.
    const counted = yield* trySessionCode(db, session.tokenHash, at, codeTries)
    const typed = yield* codeHashOf(session, code)
    const claimed =
      counted === 0 ? 0 : yield* claimSessionCode(db, session.tokenHash, typed, expiresAtOf(at, confirmedForMs))
    if (claimed === 0) {
      return yield* Effect.fail(new ConfirmationCodeInvalid())
    }
  })

/**
 * Asked before live money leaves or live provider keys change. A stolen
 * browser session cannot read the seller's email. An API key is a server's
 * own secret and test mode moves nothing, so neither is asked.
 */
export const requireConfirmation: Effect.Effect<void, ConfirmationRequired, CurrentSession | CurrentKeyMode> = Effect.gen(
  function* () {
    const session = yield* CurrentSession
    if (session !== undefined && !session.confirmed && (yield* CurrentKeyMode) === "live") {
      return yield* Effect.fail(new ConfirmationRequired())
    }
  }
)
