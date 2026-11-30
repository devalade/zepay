import { Clock, Effect, Option } from "effect"
import { ConnectorAuthFailed } from "@zepay/domain"
import type { WebhookRequest } from "../protocol.ts"

export const feexpayTimestampHeader = "x-feexpay-timestamp"
export const feexpayDeliveryHeader = "x-feexpay-delivery-id"
export const feexpaySignatureHeader = "x-feexpay-signature"

const windowMillis = 300_000

const fromHex = (value: string): Option.Option<Uint8Array> => {
  if (value.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(value)) {
    return Option.none()
  }
  const bytes = new Uint8Array(new ArrayBuffer(value.length / 2))
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16)
  }
  return Option.some(bytes)
}

const constantTimeEqual = (left: Uint8Array, right: Uint8Array): boolean => {
  if (left.length !== right.length) {
    return false
  }
  let difference = 0
  for (let index = 0; index < left.length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0)
  }
  return difference === 0
}

const signatureOf = (
  secret: string,
  timestamp: string,
  deliveryId: string,
  rawBody: string
): Effect.Effect<Uint8Array> =>
  Effect.promise(async () => {
    const encoder = new TextEncoder()
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
      "sign"
    ])
    const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${deliveryId}.${rawBody}`))
    return new Uint8Array(digest)
  })

const signaturesOf = (header: string): ReadonlyArray<string> => {
  const values: Array<string> = []
  for (const part of header.split(",")) {
    const separator = part.indexOf("=")
    if (separator <= 0 || part.slice(0, separator).trim() !== "v1") {
      continue
    }
    const value = part.slice(separator + 1).trim()
    if (value !== "") {
      values.push(value)
    }
  }
  return values
}

/**
 * HMAC-SHA256 of `"<timestamp>.<delivery id>.<raw body>"`, inside a 300 second
 * window, with any one of the `v1` values allowed to match. The clock is the
 * Effect `Clock`, so a test can move time without waiting.
 */
export const verifyFeexpayWebhook = (
  secret: string,
  request: WebhookRequest
): Effect.Effect<void, ConnectorAuthFailed> =>
  Effect.gen(function*() {
    const timestamp = request.headers[feexpayTimestampHeader]
    const deliveryId = request.headers[feexpayDeliveryHeader]
    const header = request.headers[feexpaySignatureHeader]
    if (timestamp === undefined || deliveryId === undefined || header === undefined) {
      return yield* new ConnectorAuthFailed()
    }
    const seconds = Number.parseInt(timestamp, 10)
    const now = yield* Clock.currentTimeMillis
    if (Number.isNaN(seconds) || Math.abs(now - seconds * 1000) > windowMillis) {
      return yield* new ConnectorAuthFailed()
    }
    const expected = yield* signatureOf(secret, timestamp, deliveryId, request.rawBody)
    for (const signature of signaturesOf(header)) {
      const received = fromHex(signature)
      if (Option.isSome(received) && constantTimeEqual(expected, received.value)) {
        return
      }
    }
    return yield* new ConnectorAuthFailed()
  })
