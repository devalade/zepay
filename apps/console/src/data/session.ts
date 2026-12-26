import type { MerchantProfile } from "@zepay/api-spec"
import { makeZepayClient } from "@zepay/sdk"
import type { ZepayClient } from "@zepay/sdk"
import { Effect } from "effect"
import { normalizeEmail } from "./email.ts"
import { clearStoredKey, keyHint, normalizeKey, readStoredKey, storeKey } from "./key.ts"
import { layerMock, layerMockNew } from "./Mock.ts"
import { Zepay } from "./Zepay.ts"

/** Who is signed in, and the client their session calls Zepay with. */
export interface Session {
  readonly client: ZepayClient
  readonly merchant: MerchantProfile
  readonly demo: boolean
  /** The secret key this tab was signed in with, shortened. Absent after an email sign-in. */
  readonly keyHint: string | undefined
}

export interface SessionPlace {
  readonly baseUrl: string
  readonly storage: Storage
}

/** Demo data is only ever asked for: `?mock=1`, or VITE_ZEPAY_MOCK=1 at build time. */
export const demoRequested = (search: URLSearchParams, configured: string | undefined): boolean =>
  search.has("mock") || configured === "1"

const openDemo = Effect.gen(function* () {
  const client = yield* Zepay
  const session: Session = { client, merchant: yield* client.merchant.get(), demo: true, keyHint: undefined }
  return session
}).pipe(Effect.orDie)

export const demoSession: Effect.Effect<Session> = openDemo.pipe(Effect.provide(layerMock))

/** The demo as a seller who just signed up: `?mock=new`. */
export const newDemoSession: Effect.Effect<Session> = openDemo.pipe(Effect.provide(layerMockNew))

/**
 * The key in this tab, or the cookie an email link left. The API says who it
 * belongs to before anything is drawn; when it cannot, there is no session.
 */
export const openSession = ({ baseUrl, storage }: SessionPlace): Effect.Effect<Session | undefined> =>
  Effect.gen(function* () {
    const key = readStoredKey(storage)
    const client = yield* makeZepayClient(
      key === undefined ? { baseUrl, credentials: "include" } : { baseUrl, apiKey: key }
    )
    return {
      client,
      merchant: yield* client.merchant.get(),
      demo: false,
      keyHint: key === undefined ? undefined : keyHint(key)
    }
  }).pipe(Effect.orElseSucceed(() => undefined))

export const signInWithKey = ({ baseUrl, storage }: SessionPlace, typed: string) =>
  Effect.gen(function* () {
    const apiKey = normalizeKey(typed)
    const client = yield* makeZepayClient({ baseUrl, apiKey })
    yield* client.merchant.get()
    storeKey(storage, apiKey)
  })

export const sendSignInLink = ({ baseUrl }: SessionPlace, email: string) =>
  Effect.gen(function* () {
    const client = yield* makeZepayClient({ baseUrl, credentials: "include" })
    yield* client.auth.requestEmailLink(normalizeEmail(email))
  })

export const signOut = ({ baseUrl, storage }: SessionPlace): Effect.Effect<void> =>
  Effect.gen(function* () {
    clearStoredKey(storage)
    const client = yield* makeZepayClient({ baseUrl, credentials: "include" })
    yield* client.auth.signOut()
  }).pipe(Effect.ignore)
