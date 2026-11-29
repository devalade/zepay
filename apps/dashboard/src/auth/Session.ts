import { makeZepayClient } from "@zepay/sdk"
import { Context, Effect, Layer } from "effect"
import type { ZepayFailure } from "#sdk/Zepay"
import { normalizeEmail } from "./email.ts"
import { clearStoredKey, normalizeKey, storeKey } from "./key.ts"

export interface AuthSessionShape {
  readonly signIn: (candidate: string) => Effect.Effect<void, ZepayFailure>
  readonly sendLink: (email: string) => Effect.Effect<void, ZepayFailure>
  readonly signOut: () => Effect.Effect<void>
}

// The console's only source of a session, either way in: a pasted secret key
// kept in this tab, or an email link that leaves an HttpOnly cookie behind.
// Signing in or out reloads so every page boots with a client built for it.
export class AuthSession extends Context.Service<AuthSession, AuthSessionShape>()(
  "@zepay/dashboard/AuthSession"
) {}

export interface AuthSessionOptions {
  readonly baseUrl: string
  readonly storage: Storage
  readonly leave: () => void
}

export const authSessionLayer = (options: AuthSessionOptions): Layer.Layer<AuthSession> =>
  Layer.effect(
    AuthSession,
    Effect.sync(() =>
      AuthSession.of({
        // A GET is the cheapest authenticated call and the one route every
        // merchant key can make. A wrong key comes back as the typed
        // `Unauthorized` error, which the sign-in screen renders as-is.
        signIn: (candidate) =>
          Effect.gen(function* () {
            const credential = normalizeKey(candidate)
            const client = yield* makeZepayClient({ baseUrl: options.baseUrl, apiKey: credential })
            yield* client.payments.list({ limit: 1 })
            yield* Effect.sync(() => {
              storeKey(options.storage, credential)
              options.leave()
            })
          }),
        sendLink: (email) =>
          Effect.gen(function* () {
            const client = yield* makeZepayClient({
              baseUrl: options.baseUrl,
              credentials: "include"
            })
            yield* client.auth.requestEmailLink(normalizeEmail(email))
          }),
        signOut: () =>
          Effect.gen(function* () {
            const client = yield* makeZepayClient({
              baseUrl: options.baseUrl,
              credentials: "include"
            })
            yield* client.auth.signOut().pipe(Effect.ignore)
            yield* Effect.sync(() => {
              clearStoredKey(options.storage)
              options.leave()
            })
          })
      })
    )
  )
