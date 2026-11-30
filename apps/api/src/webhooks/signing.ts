import { Clock, Effect } from "effect"

/** The old secret stays valid this long after a roll, so a receiver can swap it over. */
export const previousSecretWindowMs = 24 * 60 * 60 * 1000

export interface SigningEndpoint {
  readonly secret: string
  readonly previous_secret: string | null
  readonly previous_secret_expires_at: string | null
}

const expiryOf = (endpoint: SigningEndpoint): number | undefined => {
  if (endpoint.previous_secret === null || endpoint.previous_secret_expires_at === null) {
    return undefined
  }
  const parsed = Date.parse(endpoint.previous_secret_expires_at)
  return Number.isNaN(parsed) ? undefined : parsed
}

/** The current secret first, then the previous one while its 24-hour window is open. */
export const activeSecrets = (endpoint: SigningEndpoint, nowMillis: number): ReadonlyArray<string> => {
  const expiry = expiryOf(endpoint)
  if (endpoint.previous_secret === null || expiry === undefined || nowMillis >= expiry) {
    return [endpoint.secret]
  }
  return [endpoint.secret, endpoint.previous_secret]
}

export const activeSecretsNow = (endpoint: SigningEndpoint): Effect.Effect<ReadonlyArray<string>> =>
  Effect.map(Clock.currentTimeMillis, (now) => activeSecrets(endpoint, now))

export const signWithSecret = (secret: string, timestampSeconds: number, body: string): Promise<string> =>
  crypto.subtle
    .importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
    .then((key) => crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestampSeconds}.${body}`)))
    .then((signature) =>
      Array.from(new Uint8Array(signature))
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("")
    )

/**
 * The header keeps its existing shape and repeats `v1` once per active secret,
 * so a receiver that checks any one of them accepts the delivery during a roll.
 */
export const signatureHeader = (
  secrets: ReadonlyArray<string>,
  timestampSeconds: number,
  body: string
): Promise<string> =>
  Promise.all(secrets.map((secret) => signWithSecret(secret, timestampSeconds, body))).then(
    (signatures) => `t=${timestampSeconds},${signatures.map((signature) => `v1=${signature}`).join(",")}`
  )
