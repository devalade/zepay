import { Effect, Schema } from "effect"
import { decodeBase64, encodeBase64, envelopeKey } from "./envelope.ts"

/**
 * The vault's KEK version. One version is live today; the field is written on
 * every token so a rotation can rewrap each DEK instead of breaking old tokens.
 */
export const vaultKeyVersion = 1

export class VaultKeyMisconfigured extends Schema.TaggedError<VaultKeyMisconfigured>()(
  "VaultKeyMisconfigured",
  { message: Schema.String }
) {}

const kekBytes = 32

const rawKeyOf = Effect.fn("vault.rawKeyOf")(function* (
  secret: string | undefined
): Effect.fn.Return<Uint8Array, VaultKeyMisconfigured> {
  if (secret === undefined || secret.length === 0) {
    return yield* new VaultKeyMisconfigured({ message: "VAULT_KEK is not set" })
  }
  const raw = yield* Effect.try({
    try: () => decodeBase64(secret),
    catch: () => new VaultKeyMisconfigured({ message: "VAULT_KEK is not base64" })
  })
  if (raw.length !== kekBytes) {
    return yield* new VaultKeyMisconfigured({
      message: `VAULT_KEK must decode to ${kekBytes} bytes`
    })
  }
  return raw
})

export const kekOf = Effect.fn("vault.kekOf")(function* (
  secret: string | undefined
): Effect.fn.Return<CryptoKey, VaultKeyMisconfigured> {
  return yield* envelopeKey(yield* rawKeyOf(secret))
})

/**
 * The same code each time the same card is typed at the same merchant. It is
 * keyed, because a plain hash of a card number can be undone by trying them
 * all, and by merchant, so a card cannot be followed from one to another.
 */
export const cardFingerprintOf = Effect.fn("vault.cardFingerprintOf")(function* (
  secret: string | undefined,
  merchantId: string,
  number: string
): Effect.fn.Return<string, VaultKeyMisconfigured> {
  const raw = yield* rawKeyOf(secret)
  const text = new TextEncoder()
  const signed = yield* Effect.promise(async () => {
    const base = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"])
    const key = await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: text.encode("zepay card fingerprint v1") },
      base,
      { name: "HMAC", hash: "SHA-256", length: 256 },
      false,
      ["sign"]
    )
    return crypto.subtle.sign("HMAC", key, text.encode(`${merchantId}:${number}`))
  })
  return encodeBase64(new Uint8Array(signed))
})

/**
 * The boot check. A deployment without a usable KEK must refuse to serve rather
 * than mint a token it cannot open again.
 */
export const validateVaultKey = (env: Env): Effect.Effect<void> =>
  kekOf(env.VAULT_KEK).pipe(
    Effect.tapError((error) => Effect.logError(`vault is not usable: ${error.message}`)),
    Effect.orDie
  )
