import { Effect } from "effect"

/**
 * A UUID derived from a stable key. FeexPay treats `Idempotency-Key` as the
 * idempotency id of a request, so a retried attempt has to send the same one and
 * receive the replayed answer instead of starting a second movement of money.
 */
export const uuidFromKey = (key: string): Effect.Effect<string> =>
  Effect.promise(async () => {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)))
    digest[6] = ((digest[6] ?? 0) & 0x0f) | 0x50
    digest[8] = ((digest[8] ?? 0) & 0x3f) | 0x80
    const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")
    return [
      hex.slice(0, 8),
      hex.slice(8, 12),
      hex.slice(12, 16),
      hex.slice(16, 20),
      hex.slice(20, 32)
    ].join("-")
  })
