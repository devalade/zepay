import { Effect, Schema } from "effect"

/**
 * One AES-GCM envelope for every secret the API stores. Connector credentials
 * and card vault records share this codec, so there is a single cipher to
 * review and one place that owns the 96-bit IV rule: a fresh IV per seal, never
 * reused.
 */
export const Sealed = Schema.Struct({
  v: Schema.Literal(1),
  iv: Schema.String,
  data: Schema.String
})

export type Sealed = typeof Sealed.Type

const SealedJson = Schema.fromJsonString(Sealed)

export class EnvelopeUndecryptable extends Schema.TaggedError<EnvelopeUndecryptable>()(
  "EnvelopeUndecryptable",
  { message: Schema.String }
) {}

export const decodeBase64 = (text: string): Uint8Array => {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

export const encodeBase64 = (bytes: Uint8Array): string => {
  let binary = ""
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

export const envelopeKey = Effect.fn("vault.envelopeKey")(function* (
  raw: Uint8Array
): Effect.fn.Return<CryptoKey> {
  return yield* Effect.promise(() =>
    crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"])
  )
})

export const seal = Effect.fn("vault.seal")(function* (
  key: CryptoKey,
  plaintext: Uint8Array
): Effect.fn.Return<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = yield* Effect.promise(() =>
    crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext)
  )
  const sealed: Sealed = {
    v: 1,
    iv: encodeBase64(iv),
    data: encodeBase64(new Uint8Array(ciphertext))
  }
  return sealed
})

export const open = Effect.fn("vault.open")(function* (
  key: CryptoKey,
  sealed: Sealed
): Effect.fn.Return<Uint8Array, EnvelopeUndecryptable> {
  return yield* Effect.tryPromise({
    try: async () =>
      new Uint8Array(
        await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: decodeBase64(sealed.iv) },
          key,
          decodeBase64(sealed.data)
        )
      ),
    catch: (cause) =>
      new EnvelopeUndecryptable({
        message: cause instanceof Error ? cause.message : String(cause)
      })
  })
})

export const encodeSealed = (sealed: Sealed): string => Schema.encodeSync(SealedJson)(sealed)

export const decodeSealed = Effect.fn("vault.decodeSealed")(function* (
  text: string
): Effect.fn.Return<Sealed, EnvelopeUndecryptable> {
  return yield* Schema.decodeUnknownEffect(SealedJson)(text).pipe(
    Effect.mapError(() => new EnvelopeUndecryptable({ message: "sealed envelope is not the v1 shape" }))
  )
})
