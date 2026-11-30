import { Schema } from "effect"
import { MerchantId, PaymentId, PriceId, ProductId, SubscriptionId, TokenId } from "../ids.ts"
import { Money } from "../money.ts"
import { PriceInterval } from "../selling/price.ts"
import { Timestamp } from "../time.ts"

export const subscriptionStates = ["incomplete", "active", "past_due", "canceling", "ended"] as const

export const SubscriptionState = Schema.Literals(subscriptionStates)

export type SubscriptionState = typeof SubscriptionState.Type

export const subscriptionMethodKinds = ["card", "mobile_money", "bank_transfer", "wallet_redirect"] as const

export const SubscriptionMethodKind = Schema.Literals(subscriptionMethodKinds)

export type SubscriptionMethodKind = typeof SubscriptionMethodKind.Type

/**
 * The days a missed renewal may still be paid before the subscription ends.
 * The retries themselves follow the recovery plan in `@zepay/core`.
 */
export const gracePeriodDays = 7

export const Subscription = Schema.Struct({
  id: SubscriptionId,
  merchantId: MerchantId,
  productId: ProductId,
  priceId: PriceId,
  subscriberEmail: Schema.String,
  state: SubscriptionState,
  amount: Money,
  interval: PriceInterval,
  // The first paid period starts when the subscription activates. Later
  // periods are anchored to this instant, so a month-end start never drifts.
  anchorAt: Timestamp,
  currentPeriodStart: Timestamp,
  currentPeriodEnd: Timestamp,
  periodIndex: Schema.Int,
  cancelAtPeriodEnd: Schema.Boolean,
  methodKind: SubscriptionMethodKind,
  cardToken: Schema.optionalKey(TokenId),
  firstPaymentId: Schema.optionalKey(PaymentId),
  graceEndsAt: Schema.optionalKey(Timestamp),
  lastRenewalAt: Schema.optionalKey(Timestamp),
  createdAt: Timestamp,
  updatedAt: Timestamp
})

export type Subscription = typeof Subscription.Type

export const subscriptionPeriodStates = ["paid", "current", "failed"] as const

export const SubscriptionPeriodState = Schema.Literals(subscriptionPeriodStates)

export type SubscriptionPeriodState = typeof SubscriptionPeriodState.Type

export const SubscriptionPeriod = Schema.Struct({
  subscriptionId: SubscriptionId,
  index: Schema.Int,
  startAt: Timestamp,
  endAt: Timestamp,
  state: SubscriptionPeriodState,
  paymentId: Schema.optionalKey(PaymentId)
})

export type SubscriptionPeriod = typeof SubscriptionPeriod.Type

export const renewalAttemptStates = ["succeeded", "declined", "pending", "awaiting_payment"] as const

export const RenewalAttemptState = Schema.Literals(renewalAttemptStates)

export type RenewalAttemptState = typeof RenewalAttemptState.Type

export const RenewalAttempt = Schema.Struct({
  id: Schema.String,
  subscriptionId: SubscriptionId,
  periodIndex: Schema.Int,
  attempt: Schema.Int,
  state: RenewalAttemptState,
  paymentId: Schema.optionalKey(PaymentId),
  errorCode: Schema.optionalKey(Schema.String),
  createdAt: Timestamp
})

export type RenewalAttempt = typeof RenewalAttempt.Type

export const renewalReminderKinds = [
  "before_due",
  "due",
  "recovery_1",
  "recovery_2",
  "recovery_3"
] as const

export const RenewalReminderKind = Schema.Literals(renewalReminderKinds)

export type RenewalReminderKind = typeof RenewalReminderKind.Type

export const RenewalReminder = Schema.Struct({
  subscriptionId: SubscriptionId,
  periodIndex: Schema.Int,
  kind: RenewalReminderKind,
  sentAt: Timestamp
})

export type RenewalReminder = typeof RenewalReminder.Type

/** The one value a subscription's Durable Object owns and projects to D1. */
export const SubscriptionRecord = Schema.Struct({
  subscription: Subscription,
  periods: Schema.Array(SubscriptionPeriod),
  renewals: Schema.Array(RenewalAttempt),
  reminders: Schema.Array(RenewalReminder)
})

export type SubscriptionRecord = typeof SubscriptionRecord.Type
