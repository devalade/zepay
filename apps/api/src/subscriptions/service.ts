import { DateTime, Effect, Schema } from "effect"
import {
  PriceId,
  ProductId,
  SubscriptionId,
  Timestamp
} from "@zepay/domain"
import type {
  DomainError,
  MerchantId,
  PaymentIntent,
  PaymentId,
  PriceInterval,
  RenewalReminderKind,
  Subscription,
  SubscriptionMethodKind,
  SubscriptionRecord
} from "@zepay/domain"
import { hasLiveSecretKey } from "../db/merchants.ts"
import { firstPaymentFacts } from "../db/subscriptions.ts"
import { decodeError } from "../payments/protocol.ts"
import { provisionNetworkTokenOf } from "../vault/client.ts"
import { SubscriptionCommandSchema } from "./protocol.ts"
import { SubscriptionResultSchema } from "./protocol.ts"
import type { SubscriptionCommand, SubscriptionStub } from "./protocol.ts"

const decodeTimestamp = Schema.decodeUnknownSync(Timestamp)
const decodeProductId = Schema.decodeUnknownSync(ProductId)
const decodePriceId = Schema.decodeUnknownSync(PriceId)
const decodeResult = Schema.decodeUnknownSync(SubscriptionResultSchema)

export const subscriptionStub = (env: Env, id: SubscriptionId): SubscriptionStub =>
  env.SUBSCRIPTION.get(env.SUBSCRIPTION.idFromName(id))

export const sendSubscription = (
  env: Env,
  id: SubscriptionId,
  command: SubscriptionCommand
): Effect.Effect<SubscriptionRecord, DomainError> =>
  Effect.gen(function* () {
    const json = yield* Effect.tryPromise({
      try: () =>
        subscriptionStub(env, id).execute(
          JSON.stringify(Schema.encodeSync(SubscriptionCommandSchema)(command))
        ),
      catch: (cause) =>
        new Error(
          `SubscriptionDO ${command._tag} failed: ${cause instanceof Error ? cause.message : String(cause)}`
        )
    }).pipe(Effect.orDie)
    const result = decodeResult(JSON.parse(String(json)))
    if (!result.ok) {
      return yield* Effect.fail(decodeError(result.error))
    }
    return result.record
  })

export const readSubscription = (
  env: Env,
  id: SubscriptionId
): Effect.Effect<SubscriptionRecord, DomainError> =>
  sendSubscription(env, id, { _tag: "get" })

export const startSubscription = (
  env: Env,
  input: {
    readonly subscriptionId: SubscriptionId
    readonly merchantId: MerchantId
    readonly productId: Subscription["productId"]
    readonly priceId: Subscription["priceId"]
    readonly subscriberEmail: string
    readonly amount: Subscription["amount"]
    readonly interval: PriceInterval
    readonly methodKind: SubscriptionMethodKind
    readonly cardToken?: Subscription["cardToken"]
    readonly paymentId: PaymentId
    readonly at: string
  }
): Effect.Effect<SubscriptionRecord, DomainError> => {
  const command = {
    _tag: "start" as const,
    subscriptionId: input.subscriptionId,
    merchantId: input.merchantId,
    productId: input.productId,
    priceId: input.priceId,
    subscriberEmail: input.subscriberEmail,
    amount: input.amount,
    interval: input.interval,
    methodKind: input.methodKind,
    paymentId: input.paymentId,
    at: decodeTimestamp(input.at)
  }
  return sendSubscription(
    env,
    input.subscriptionId,
    input.cardToken === undefined ? command : { ...command, cardToken: input.cardToken }
  )
}

export const renewSubscription = (
  env: Env,
  id: SubscriptionId,
  paymentId: PaymentId,
  at: string
): Effect.Effect<SubscriptionRecord, DomainError> =>
  sendSubscription(env, id, {
    _tag: "renew",
    paymentId,
    at: decodeTimestamp(at)
  })

export const missSubscription = (
  env: Env,
  id: SubscriptionId,
  input: {
    readonly attempt: number
    readonly state: "declined" | "awaiting_payment"
    readonly paymentId?: PaymentId
    readonly errorCode?: string
    readonly at: string
  }
): Effect.Effect<SubscriptionRecord, DomainError> => {
  const base = {
    _tag: "miss" as const,
    attempt: input.attempt,
    state: input.state,
    at: decodeTimestamp(input.at)
  }
  const withPayment =
    input.paymentId === undefined ? base : { ...base, paymentId: input.paymentId }
  return sendSubscription(
    env,
    id,
    input.errorCode === undefined ? withPayment : { ...withPayment, errorCode: input.errorCode }
  )
}

export const cancelSubscription = (
  env: Env,
  id: SubscriptionId,
  at: string
): Effect.Effect<SubscriptionRecord, DomainError> =>
  sendSubscription(env, id, { _tag: "cancel", at: decodeTimestamp(at) })

export const endSubscription = (
  env: Env,
  id: SubscriptionId,
  at: string
): Effect.Effect<SubscriptionRecord, DomainError> =>
  sendSubscription(env, id, { _tag: "end", at: decodeTimestamp(at) })

export const markReminder = (
  env: Env,
  id: SubscriptionId,
  input: { readonly periodIndex: number; readonly kind: RenewalReminderKind; readonly at: string }
): Effect.Effect<SubscriptionRecord, DomainError> =>
  sendSubscription(env, id, {
    _tag: "reminder",
    periodIndex: input.periodIndex,
    kind: input.kind,
    at: decodeTimestamp(input.at)
  })

export const subscriptionIdOf = (value: string): Effect.Effect<SubscriptionId> =>
  Schema.decodeUnknownEffect(SubscriptionId)(value).pipe(Effect.orDie)

/**
 * How a renewal is charged, whichever way it is paid: what the payment says
 * about itself, which receipts, search and access read, and the key mode of the
 * first payment, so a test subscription never renews with real money.
 */
export const renewalTermsOf = (env: Env, subscription: Subscription) =>
  Effect.gen(function* () {
    const facts = yield* firstPaymentFacts(env.DB, subscription.id)
    const metadata = {
      subscription_id: subscription.id,
      subscription_renewal: "true",
      renewal_period: String(subscription.periodIndex + 1),
      product_id: subscription.productId,
      price_id: subscription.priceId,
      subscriber_email: subscription.subscriberEmail
    }
    const stored = facts?.key_mode ?? undefined
    const live =
      stored === undefined ? yield* hasLiveSecretKey(env.DB, subscription.merchantId) : stored === "live"
    const userId = facts?.user_id ?? undefined
    return {
      metadata: userId === undefined ? metadata : { ...metadata, user_id: userId },
      keyMode: live ? ("live" as const) : ("test" as const)
    }
  })

const methodKindOf = (intent: PaymentIntent): SubscriptionMethodKind => {
  switch (intent.paymentMethod?._tag) {
    case "card":
      return "card"
    case "mobile_money":
      return "mobile_money"
    case "bank_transfer":
      return "bank_transfer"
    case "wallet_redirect":
      return "wallet_redirect"
    case undefined:
      return "card"
  }
}

const intervalOf = (value: string | undefined): PriceInterval =>
  value === "year" ? "year" : "month"

/**
 * A payment that succeeded may be the first payment of a subscription or a
 * renewal paid through its link. The metadata the payment page wrote decides
 * which, and both paths go through the subscription's own Durable Object.
 */
export const settleSubscriptionPayment = (
  env: Env,
  intent: PaymentIntent
): Effect.Effect<Subscription | undefined, DomainError> =>
  Effect.gen(function* () {
    if (intent.state !== "succeeded") {
      return undefined
    }
    const subscriptionValue = intent.metadata["subscription_id"]
    if (subscriptionValue === undefined || subscriptionValue === "") {
      return undefined
    }
    const id = yield* subscriptionIdOf(subscriptionValue)
    const at = DateTime.formatIso(intent.updatedAt)
    if (intent.metadata["subscription_renewal"] === "true") {
      const record = yield* renewSubscription(env, id, intent.id, at)
      return record.subscription
    }
    if (intent.metadata["subscription_intent"] !== "pending") {
      return undefined
    }
    const productId = intent.metadata["product_id"]
    const priceId = intent.metadata["price_id"]
    const email = intent.metadata["subscriber_email"]
    if (productId === undefined || priceId === undefined || email === undefined) {
      return undefined
    }
    const requested = {
      subscriptionId: id,
      merchantId: intent.merchantId,
      productId: decodeProductId(productId),
      priceId: decodePriceId(priceId),
      subscriberEmail: email,
      amount: intent.amount,
      interval: intervalOf(intent.metadata["price_interval"]),
      methodKind: methodKindOf(intent),
      paymentId: intent.id,
      at
    }
    const method = intent.paymentMethod
    if (method?._tag === "card") {
      yield* provisionNetworkTokenOf(env, intent.merchantId, method.token)
    }
    const input =
      method?._tag === "card" ? { ...requested, cardToken: method.token } : requested
    const record = yield* startSubscription(env, input)
    return record.subscription
  })
