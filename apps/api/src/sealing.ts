import { Effect, Option, Predicate, Schema } from "effect"

/**
 * Connector credentials are sealed before they reach D1. This is the envelope
 * `VaultDO` (U09) will own; until then the key comes from the `VAULT_KEY`
 * secret and a run without it refuses to store credentials rather than writing
 * them in the clear.
 */
const Envelope = Schema.Struct({
  v: Schema.Literal(1),
  iv: Schema.String,
  data: Schema.String
})

export const vaultKeyOf = (env: Env): Option.Option<string> => {
  const value = env.VAULT_KEY
  return Predicate.isString(value) && value.length > 0 ? Option.some(value) : Option.none()
}

const bytesOf = (input: string): Uint8Array => {
  const binary = atob(input)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

const base64Of = (bytes: Uint8Array): string => {
  let binary = ""
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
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
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const plaintext = new TextEncoder().encode(JSON.stringify(credentials))
  const ciphertext = yield* Effect.promise(() =>
    crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext)
  )
  return yield* Schema.encodeEffect(Schema.fromJsonString(Envelope))({
    v: 1,
    iv: base64Of(iv),
    data: base64Of(new Uint8Array(ciphertext))
  }).pipe(Effect.orDie)
})

export const openCredentials = Effect.fn("sealing.open")(function* (
  secret: string,
  sealed: string
): Effect.fn.Return<Readonly<Record<string, string>>> {
  const decoded = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Envelope))(sealed).pipe(
    Effect.orDie
  )
  const key = yield* keyOf(secret)
  const plaintext = yield* Effect.promise(() =>
    crypto.subtle.decrypt({ name: "AES-GCM", iv: bytesOf(decoded.iv) }, key, bytesOf(decoded.data))
  )
  const text = new TextDecoder().decode(plaintext)
  const parsed = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(text).pipe(
    Effect.orDie
  )
  return yield* Schema.decodeUnknownEffect(Schema.Record(Schema.String, Schema.String))(parsed).pipe(
    Effect.orDie
  )
})
