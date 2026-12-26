import { Effect } from "effect"
import type { PaymentEvent, PaymentIntent } from "@zepay/domain"
import { encodeReceipt } from "../webhooks/messages.ts"

const mayHaveEmail = (intent: PaymentIntent): boolean =>
  ["email", "subscriber_email", "subscription_id"].some((key) => (intent.metadata[key] ?? "") !== "")

/**
 * Asks the queue for a receipt once money is taken. Every capture asks, and the
 * payment's claim lets only the first one send, so sending never holds up the
 * payment.
 */
export const enqueueReceipt = (
  queue: Queue,
  intent: PaymentIntent,
  events: ReadonlyArray<PaymentEvent>
): Effect.Effect<void> => {
  const paid = events.some((event) => event._tag === "payment_captured" || event._tag === "payment_recovered")
  return paid && mayHaveEmail(intent)
    ? Effect.tryPromise({
        try: () => queue.send(encodeReceipt({ receiptFor: intent.id })),
        catch: String
      }).pipe(
        Effect.asVoid,
        Effect.catch((error) => Effect.logError(`receipt for ${intent.id} was not queued: ${error}`))
      )
    : Effect.void
}
