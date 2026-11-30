import { Effect } from "effect"
import { ConnectorAuthFailed } from "@zepay/domain"
import type { WebhookRequest } from "../protocol.ts"

export const kkiapaySecretHeader = "x-kkiapay-secret"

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

/**
 * The dashboard hash secret travels in `x-kkiapay-secret`. It is compared to
 * the stored secret byte for byte, without stopping at the first difference.
 */
export const verifyKkiapayWebhook = (
  secret: string,
  request: WebhookRequest
): Effect.Effect<void, ConnectorAuthFailed> => {
  const received = request.headers[kkiapaySecretHeader]
  if (received === undefined) {
    return Effect.fail(new ConnectorAuthFailed())
  }
  const encoder = new TextEncoder()
  return constantTimeEqual(encoder.encode(received), encoder.encode(secret))
    ? Effect.void
    : Effect.fail(new ConnectorAuthFailed())
}
