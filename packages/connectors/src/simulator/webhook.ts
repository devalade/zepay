import { Option, Schema } from "effect"
import { WebhookEvent } from "../protocol.ts"
import type { WebhookRequest } from "../protocol.ts"
import { constantTimeEqual, fromHex, hmacSha256, toHex } from "./hmac.ts"

export const simulatorWebhookHeader = "x-simulator-signature"

export const signSimulatorWebhook = (secret: string, rawBody: string): string => toHex(hmacSha256(secret, rawBody))

export const verifySimulatorWebhook = (secret: string, request: WebhookRequest): boolean => {
  const provided = request.headers[simulatorWebhookHeader]
  if (provided === undefined) {
    return false
  }
  return Option.match(fromHex(provided), {
    onNone: () => false,
    onSome: (bytes) => constantTimeEqual(hmacSha256(secret, request.rawBody), bytes)
  })
}

/**
 * The simulator signs the neutral event shape itself: its wire body is a
 * `WebhookEvent`, so a test can post one at the API worker without translating
 * anything.
 */
export const simulatorWebhookRequest = (secret: string, event: WebhookEvent): WebhookRequest => {
  const rawBody = Schema.encodeSync(Schema.fromJsonString(WebhookEvent))(event)
  return {
    rawBody,
    headers: { [simulatorWebhookHeader]: signSimulatorWebhook(secret, rawBody) }
  }
}
