import { Clock, Effect, Option } from "effect"
import { ConnectorAuthFailed } from "@zepay/domain"
import type { WebhookRequest } from "../protocol.ts"

export const fedapaySignatureHeader = "x-fedapay-signature"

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

const signatureOf = (secret: string, timestamp: string, rawBody: string): Effect.Effect<Uint8Array> =>
  Effect.promise(async () => {
    const encoder = new TextEncoder()
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
      "sign"
    ])
    const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${rawBody}`))
    return new Uint8Array(digest)
  })

interface ParsedSignature {
  readonly timestamp: string
  readonly signatures: ReadonlyArray<string>
}

const parsedOf = (header: string): Option.Option<ParsedSignature> => {
  let timestamp: string | undefined
  const signatures: Array<string> = []
  for (const part of header.split(",")) {
    const separator = part.indexOf("=")
    if (separator <= 0) {
      continue
    }
    const name = part.slice(0, separator).trim()
    const value = part.slice(separator + 1).trim()
    if (name === "t") {
      timestamp = value
    } else if (name === "s" && value !== "") {
      signatures.push(value)
    }
  }
  return timestamp === undefined || signatures.length === 0
    ? Option.none()
    : Option.some({ timestamp, signatures })
}

/**
 * HMAC-SHA256 of `"<t>.<raw body>"`, inside a 300 second window, with any one
 * of the `s` values allowed to match. The clock is the Effect `Clock`, so a
 * test can move time without waiting.
 */
export const verifyFedapayWebhook = (
  secret: string,
  request: WebhookRequest
): Effect.Effect<void, ConnectorAuthFailed> =>
  Effect.gen(function*() {
    const header = request.headers[fedapaySignatureHeader]
    if (header === undefined) {
      return yield* new ConnectorAuthFailed()
    }
    const parsed = parsedOf(header)
    if (Option.isNone(parsed)) {
      return yield* new ConnectorAuthFailed()
    }
    const seconds = Number.parseInt(parsed.value.timestamp, 10)
    const now = yield* Clock.currentTimeMillis
    if (Number.isNaN(seconds) || Math.abs(now - seconds * 1000) > windowMillis) {
      return yield* new ConnectorAuthFailed()
    }
    const expected = yield* signatureOf(secret, parsed.value.timestamp, request.rawBody)
    for (const signature of parsed.value.signatures) {
      const received = fromHex(signature)
      if (Option.isSome(received) && constantTimeEqual(expected, received.value)) {
        return
      }
    }
    return yield* new ConnectorAuthFailed()
  })
