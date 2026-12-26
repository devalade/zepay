import { Clock, Effect, Option } from "effect"
import { decodeDelivery, decodePspEvent, decodeReceipt, encodePspEvent } from "./messages.ts"
import type { PspEventMessage } from "./messages.ts"
import { attemptDelivery, failDelivery, fetchWebhookSender } from "./outbound.ts"
import type { WebhookSender } from "./outbound.ts"
import { paymentLinkOfEvent } from "./references.ts"
import { nowIso } from "../time.ts"
import { reportCause } from "../telemetry/errors.ts"
import { reporterOf } from "../telemetry/send.ts"
import { sendReceipt } from "../receipts/send.ts"

export const inboundQueue = "zepay-psp-events"
export const outboundQueue = "zepay-webhooks-out"
export const deadLetterQueue = "zepay-webhooks-dlq"

const retrySeconds = 30

/**
 * Resolves the payment from the PSP reference and hands the event to that
 * payment's DO, which owns the event log and the dedupe table. A reference no
 * payment claims is dropped: no number of retries will make it resolve.
 */
const applyInbound = (env: Env, message: PspEventMessage): Effect.Effect<"ack" | "retry"> =>
  Effect.gen(function* () {
    const reference = message.event._tag === "payment" ? message.event.reference : message.event.paymentReference
    const link = yield* paymentLinkOfEvent(env.DB, message.connectorAccountId, message.event)
    if (link === undefined) {
      yield* Effect.logWarning(`psp event dropped: no payment carries the reference ${reference}`)
      return "ack" as const
    }
    const stub = env.PAYMENT.get(env.PAYMENT.idFromName(link.payment_id))
    const applied = yield* Effect.result(
      Effect.tryPromise({
        try: () => stub.applyEvent(encodePspEvent(message)),
        catch: (cause) => (cause instanceof Error ? cause.message : String(cause))
      })
    )
    if (applied._tag === "Failure") {
      yield* Effect.logError(`psp event for ${link.payment_id} failed to apply: ${applied.failure}`)
      return "retry" as const
    }
    yield* Effect.logInfo(`psp event ${message.event.eventId} on ${link.payment_id}: ${String(applied.success)}`)
    return "ack" as const
  })

const processInbound = (env: Env, batch: MessageBatch<unknown>): Effect.Effect<void> =>
  Effect.gen(function* () {
    for (const message of batch.messages) {
      const decoded = decodePspEvent(message.body)
      if (Option.isNone(decoded)) {
        yield* Effect.logWarning("psp event dropped: the message body did not decode")
        message.ack()
        continue
      }
      const outcome = yield* applyInbound(env, decoded.value)
      if (outcome === "ack") {
        message.ack()
      } else {
        message.retry({ delaySeconds: retrySeconds })
      }
    }
  })

const processOutbound = (
  env: Env,
  batch: MessageBatch<unknown>,
  sender: WebhookSender
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const at = yield* nowIso
    const timestampSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000)
    for (const message of batch.messages) {
      const receipt = decodeReceipt(message.body)
      if (Option.isSome(receipt)) {
        if ((yield* sendReceipt(env, receipt.value.receiptFor)) === "ack") {
          message.ack()
        } else {
          message.retry({ delaySeconds: retrySeconds })
        }
        continue
      }
      const decoded = decodeDelivery(message.body)
      if (Option.isNone(decoded)) {
        yield* Effect.logWarning("webhook delivery dropped: the message body did not decode")
        message.ack()
        continue
      }
      const outcome = yield* attemptDelivery(
        {
          db: env.DB,
          deliveryId: decoded.value.deliveryId,
          attempt: message.attempts,
          now: at,
          timestampSeconds
        },
        sender
      )
      if (outcome._tag === "retry") {
        yield* Effect.logWarning(`webhook delivery ${decoded.value.deliveryId} retries: ${outcome.reason}`)
        message.retry({ delaySeconds: outcome.delaySeconds })
      } else {
        message.ack()
      }
    }
  })

/**
 * The dead-letter queue only exists to close the loop: the platform already
 * retried past the configured cap, so the stored delivery becomes terminal.
 */
const processDeadLetter = (env: Env, batch: MessageBatch<unknown>): Effect.Effect<void> =>
  Effect.gen(function* () {
    const at = yield* nowIso
    for (const message of batch.messages) {
      const decoded = decodeDelivery(message.body)
      if (Option.isSome(decoded)) {
        yield* failDelivery(env.DB, decoded.value.deliveryId, at, "the retry budget was exhausted")
      }
      message.ack()
    }
  })

/**
 * The worker's queue entry point. One consumer per queue name, because a batch
 * carries the queue it came from; the sender is injectable so a test never
 * reaches the network.
 */
export const handleQueue = (
  batch: MessageBatch<unknown>,
  env: Env,
  sender: WebhookSender = fetchWebhookSender
): Promise<void> =>
  Effect.runPromise(
    Effect.gen(function* () {
      switch (batch.queue) {
        case inboundQueue:
          return yield* processInbound(env, batch)
        case outboundQueue:
          return yield* processOutbound(env, batch, sender)
        case deadLetterQueue:
          return yield* processDeadLetter(env, batch)
        default:
          yield* Effect.logError(`unknown queue ${batch.queue}, acknowledging ${batch.messages.length} messages`)
          batch.ackAll()
          return
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.andThen(
          Effect.logError(`queue ${batch.queue} failed: ${String(cause)}`),
          Effect.sync(() => reportCause(reporterOf(env), "queue", cause))
        )
      )
    )
  )
