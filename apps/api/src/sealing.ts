import { Effect, Option, Predicate, Schema } from "effect"
import { decodeSealed, encodeSealed, open, seal } from "./vault/envelope.ts"

/**
 * Connector credentials are sealed before they reach D1 with the same AES-GCM
 * envelope the card vault uses. The key comes from the `VAULT_KEY` secret and a
 * run without it refuses to store credentials rather than writing them in the
 * clear.
 */
const Credentials = Schema.Record(Schema.String, Schema.String)

export const vaultKeyOf = (env: Env): Option.Option<string> => {
  const value = env.VAULT_KEY
  return Predicate.isString(value) && value.length > 0 ? Option.some(value) : Option.none()
}

const keyOf = (secret: string): Effect.Effect<CryptoKey> =>
  Effect.promise(async () => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))
    return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"])
  })

export const sealCredentials = Effect.fn("sealing.seal")(function* (
  secret: string,
  credentials: Readonly<Record<string, string>>
): Effect.fn.Return<string> {
  const key = yield* keyOf(secret)
  const plaintext = new TextEncoder().encode(JSON.stringify(credentials))
  return encodeSealed(yield* seal(key, plaintext))
})

export const openCredentials = Effect.fn("sealing.open")(function* (
  secret: string,
  sealed: string
): Effect.fn.Return<Readonly<Record<string, string>>> {
  const key = yield* keyOf(secret)
  const plaintext = yield* open(
    key,
    yield* decodeSealed(sealed).pipe(Effect.orDie)
  ).pipe(Effect.orDie)
  const parsed = yield* Schema.decodeUnknownEffect(
    Schema.fromJsonString(Schema.Unknown)
  )(new TextDecoder().decode(plaintext)).pipe(Effect.orDie)
  return yield* Schema.decodeUnknownEffect(Credentials)(parsed).pipe(Effect.orDie)
})
