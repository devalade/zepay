import { Effect, Schema } from "effect"
import { decodeBase64, envelopeKey } from "./envelope.ts"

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

export const kekOf = Effect.fn("vault.kekOf")(function* (
  secret: string | undefined
): Effect.fn.Return<CryptoKey, VaultKeyMisconfigured> {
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
  return yield* envelopeKey(raw)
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
