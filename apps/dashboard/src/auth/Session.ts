import { makeZepayClient } from "@zepay/sdk"
import { Context, Effect, Layer } from "effect"
import type { ZepayFailure } from "#sdk/Zepay"
import { clearStoredKey, normalizeKey, readStoredKey, storeKey } from "./key.ts"

export interface AuthSessionShape {
  readonly key: string | undefined
  readonly signIn: (candidate: string) => Effect.Effect<void, ZepayFailure>
  readonly signOut: () => Effect.Effect<void>
}

// The console's only source of a secret key. Sign-in proves the pasted key
// against an authenticated read before keeping it, then reloads so every page
// boots with a client built for that key.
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
    Effect.map(Effect.sync(() => readStoredKey(options.storage)), (key) =>
      AuthSession.of({
        key,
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
        signOut: () =>
          Effect.sync(() => {
            clearStoredKey(options.storage)
            options.leave()
          })
      })
    )
  )
