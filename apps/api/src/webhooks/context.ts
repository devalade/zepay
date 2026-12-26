import { Effect, Schema } from "effect"
import { WebhookContext, toWireError } from "@zepay/api-spec"
import type { WebhookUser } from "@zepay/api-spec"
import { PaymentEvent, PaymentIntent, Subscription, makeMoney } from "@zepay/domain"
import { paymentRowById, refundedMinorOf } from "../db/payments.ts"
import { firstPaymentFacts } from "../db/subscriptions.ts"
import type { WebhookEventRow } from "../db/webhooks.ts"

const decodeEvent = Schema.decodeUnknownEffect(Schema.toCodecJson(PaymentEvent))
const decodeIntent = Schema.decodeUnknownEffect(PaymentIntent)
const decodeSubscription = Schema.decodeUnknownEffect(Subscription)
const encodeContext = Schema.encodeSync(WebhookContext)

const nothing: WebhookContext = {}

const userOf = (id: string | null | undefined, email: string | undefined): WebhookUser | undefined => {
  const known = id?.trim() ?? ""
  if (known === "") {
    return undefined
  }
  return email === undefined || email === "" ? { id: known } : { id: known, email }
}

const withUser = (context: WebhookContext, user: WebhookUser | undefined): WebhookContext =>
  user === undefined ? context : { ...context, user }

const withMode = (context: WebhookContext, mode: "test" | "live" | null | undefined): WebhookContext =>
  mode === null || mode === undefined ? context : { ...context, mode }

const failureOf = (event: PaymentEvent): WebhookContext => {
  if (event._tag !== "payment_failed") {
    return nothing
  }
  const { code, message, retryable, decline_code } = toWireError(event.error, { traceId: event.eventId }).body.error
  return {
    error: decline_code === undefined ? { code, message, retryable } : { code, message, retryable, decline_code }
  }
}

const paymentContext = (db: D1Database, eventJson: string) =>
  Effect.gen(function* () {
    const event = yield* decodeEvent(JSON.parse(eventJson)).pipe(Effect.orDie)
    const row = yield* paymentRowById(db, event.intentId)
    if (row === undefined) {
      return nothing
    }
    const intent = yield* decodeIntent(JSON.parse(row.intent_json)).pipe(Effect.orDie)
    const refunded = yield* refundedMinorOf(db, intent.merchantId, intent.id)
    const payment =
      refunded === null ? intent : { ...intent, refunded: makeMoney(BigInt(refunded), intent.amount.currency) }
    const user = userOf(intent.metadata["user_id"], intent.metadata["subscriber_email"])
    return withUser(withMode({ ...failureOf(event), payment }, row.key_mode), user)
  })

const subscriptionContext = (db: D1Database, dataJson: string) =>
  Effect.gen(function* () {
    const subscription = yield* decodeSubscription(JSON.parse(dataJson)).pipe(Effect.orDie)
    const facts = yield* firstPaymentFacts(db, subscription.id)
    const mode = facts?.key_mode === "live" || facts?.key_mode === "test" ? facts.key_mode : undefined
    return withUser(withMode(nothing, mode), userOf(facts?.user_id, subscription.subscriberEmail))
  })

/** Who and what a stored event is about, read when it is sent so a retry is never stale. */
export const deliveryContext = (db: D1Database, stored: WebhookEventRow) => {
  const context =
    stored.source === "payment"
      ? paymentContext(db, stored.event_json)
      : stored.type?.startsWith("subscription.") === true
        ? subscriptionContext(db, stored.event_json)
        : Effect.succeed(nothing)
  return Effect.map(context, encodeContext)
}
