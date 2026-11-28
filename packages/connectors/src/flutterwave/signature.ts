import { constantTimeEqual, hmacSha256, utf8 } from "../simulator/hmac.ts"
import type { WebhookRequest } from "../protocol.ts"

/** v3 sends the dashboard secret hash verbatim in this header. */
export const flutterwaveSecretHashHeader = "verif-hash"

/** v4 signs the raw body with that same hash and sends the base64 digest here. */
export const flutterwaveSignatureHeader = "flutterwave-signature"

const base64Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

const base64Digit = (index: number): string => base64Alphabet.charAt(index)

export const toBase64 = (bytes: Uint8Array): string => {
  let encoded = ""
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0
    const second = bytes[index + 1]
    const third = bytes[index + 2]
    encoded += base64Digit(first >> 2)
    encoded += base64Digit(((first & 0x03) << 4) | ((second ?? 0) >> 4))
    encoded += second === undefined ? "=" : base64Digit(((second & 0x0f) << 2) | ((third ?? 0) >> 6))
    encoded += third === undefined ? "=" : base64Digit(third & 0x3f)
  }
  return encoded
}

export const signFlutterwaveWebhook = (secretHash: string, rawBody: string): string =>
  toBase64(hmacSha256(secretHash, rawBody))

const matchesSecret = (provided: string | undefined, secret: string): boolean =>
  provided !== undefined && constantTimeEqual(utf8(provided), utf8(secret))

/**
 * A body is trusted only when `verif-hash` carries the configured secret hash,
 * and, when the v4 signature header is present too, when its HMAC over the raw
 * body matches. One mismatching check rejects the whole request.
 */
export const verifyFlutterwaveWebhook = (secretHash: string, request: WebhookRequest): boolean => {
  if (!matchesSecret(request.headers[flutterwaveSecretHashHeader], secretHash)) {
    return false
  }
  const signature = request.headers[flutterwaveSignatureHeader]
  if (signature === undefined) {
    return true
  }
  return matchesSecret(signature, signFlutterwaveWebhook(secretHash, request.rawBody))
}
