import { Effect, Option, Schema } from "effect"
import { SubscriptionId } from "@zepay/domain"
import type { SubscriptionId as SubscriptionIdType } from "@zepay/domain"
import { hexOf } from "../auth/keys.ts"

const decodeId = Schema.decodeUnknownSync(SubscriptionId)

export const subscriberLinkLifetimeMs = 30 * 24 * 60 * 60 * 1000

const keyOf = (secret: string): Promise<CryptoKey> =>
  crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  )

// 128 bits of the HMAC keep the token inside the router's 100-character path
// parameter limit while staying infeasible to forge.
const signatureOf = async (secret: string, payload: string): Promise<string> => {
  const signature = await crypto.subtle.sign("HMAC", await keyOf(secret), new TextEncoder().encode(payload))
  return hexOf(signature).slice(0, 32)
}

/**
 * The subscriber's capability link. It names the subscription, expires, and is
 * signed with the vault key, so neither a stranger nor a guessed id can read
 * or cancel someone else's subscription.
 */
export const signSubscriberToken = (
  secret: string,
  id: SubscriptionIdType,
  expiresAtMs: number
): Effect.Effect<string> =>
  Effect.promise(async () => {
    const payload = `${id}.${expiresAtMs}`
    return `${payload}.${await signatureOf(secret, payload)}`
  })

export const verifySubscriberToken = (
  secret: string,
  token: string,
  nowMs: number
): Effect.Effect<Option.Option<SubscriptionIdType>> =>
  Effect.promise(async () => {
    const [id, expires, signature, ...rest] = token.split(".")
    if (id === undefined || expires === undefined || signature === undefined || rest.length > 0) {
      return Option.none()
    }
    const expiresAt = Number(expires)
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= nowMs) {
      return Option.none()
    }
    const expected = await signatureOf(secret, `${id}.${expires}`)
    if (signature !== expected) {
      return Option.none()
    }
    return Schema.decodeUnknownOption(SubscriptionId)(id)
  })

/** Where an email sent by a workflow, which has no request, points. */
export const publicBaseUrl = (env: Env): string => {
  const configured = env.PUBLIC_URL
  return configured === undefined || configured === "" ? "https://zepay.zecreator.com" : configured
}

export const subscriberLink = (env: Env, token: string): string =>
  `${publicBaseUrl(env)}/s/${token}`

export const decodeSubscriptionId = (value: string): SubscriptionIdType => decodeId(value)
