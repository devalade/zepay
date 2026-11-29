import { Option } from "effect"
import { InvalidSubscriptionTransition, gracePeriodDays } from "@zepay/domain"
import type {
  MerchantId,
  Money,
  PaymentId,
  PriceId,
  PriceInterval,
  ProductId,
  Subscription,
  SubscriptionId,
  SubscriptionMethodKind,
  SubscriptionState,
  Timestamp,
  TokenId
} from "@zepay/domain"
import { addDays, periodEndOf } from "./period.ts"

export interface CreateSubscriptionCommand {
  readonly _tag: "create_subscription"
  readonly subscriptionId: SubscriptionId
  readonly merchantId: MerchantId
  readonly productId: ProductId
  readonly priceId: PriceId
  readonly subscriberEmail: string
  readonly amount: Money
  readonly interval: PriceInterval
  readonly methodKind: SubscriptionMethodKind
  readonly at: Timestamp
  readonly cardToken?: TokenId
}

export interface ActivateSubscriptionCommand {
  readonly _tag: "activate_subscription"
  readonly at: Timestamp
  readonly paymentId: PaymentId
}

export interface RenewSubscriptionCommand {
  readonly _tag: "renew_subscription"
  readonly at: Timestamp
  readonly paymentId: PaymentId
}

export interface MissRenewalCommand {
  readonly _tag: "miss_renewal"
  readonly at: Timestamp
}

export interface CancelSubscriptionCommand {
  readonly _tag: "cancel_subscription"
  readonly at: Timestamp
}

export interface EndSubscriptionCommand {
  readonly _tag: "end_subscription"
  readonly at: Timestamp
}

export type SubscriptionCommand =
  | CreateSubscriptionCommand
  | ActivateSubscriptionCommand
  | RenewSubscriptionCommand
  | MissRenewalCommand
  | CancelSubscriptionCommand
  | EndSubscriptionCommand

/** States in which a renewal payment may still be collected. */
const renewable: ReadonlySet<SubscriptionState> = new Set(["active", "past_due"])

const invalid = (from: string, to: string): InvalidSubscriptionTransition =>
  new InvalidSubscriptionTransition({ from, to })

const activate = (
  current: Subscription,
  command: ActivateSubscriptionCommand
): Subscription => ({
  ...current,
  state: "active",
  anchorAt: command.at,
  currentPeriodStart: command.at,
  currentPeriodEnd: periodEndOf(command.at, 1, current.interval),
  periodIndex: 1,
  firstPaymentId: command.paymentId,
  lastRenewalAt: command.at,
  updatedAt: command.at
})

const renew = (current: Subscription, command: RenewSubscriptionCommand): Subscription => {
  const periodIndex = current.periodIndex + 1
  const start = current.currentPeriodEnd
  const { graceEndsAt: _graceEndsAt, ...rest } = current
  return {
    ...rest,
    state: "active",
    periodIndex,
    currentPeriodStart: start,
    currentPeriodEnd: periodEndOf(current.anchorAt, periodIndex, current.interval),
    lastRenewalAt: command.at,
    updatedAt: command.at
  }
}

const miss = (current: Subscription, command: MissRenewalCommand): Subscription => {
  if (current.state === "past_due") {
    return { ...current, updatedAt: command.at }
  }
  return {
    ...current,
    state: "past_due",
    graceEndsAt: addDays(current.currentPeriodEnd, gracePeriodDays),
    updatedAt: command.at
  }
}

/**
 * The subscription state machine. Periods and renewal attempts are
 * append-only records the caller keeps beside this value; this function owns
 * only the lifecycle and the calendar a period is anchored to.
 */
export const transitionSubscription = (
  current: Option.Option<Subscription>,
  command: SubscriptionCommand
): Subscription | InvalidSubscriptionTransition => {
  switch (command._tag) {
    case "create_subscription": {
      const money: Money = command.amount
      const base: Subscription = {
        id: command.subscriptionId,
        merchantId: command.merchantId,
        productId: command.productId,
        priceId: command.priceId,
        subscriberEmail: command.subscriberEmail,
        state: "incomplete",
        amount: money,
        interval: command.interval,
        anchorAt: command.at,
        currentPeriodStart: command.at,
        currentPeriodEnd: periodEndOf(command.at, 1, command.interval),
        periodIndex: 1,
        cancelAtPeriodEnd: false,
        methodKind: command.methodKind,
        createdAt: command.at,
        updatedAt: command.at
      }
      const withToken =
        command.cardToken === undefined ? base : { ...base, cardToken: command.cardToken }
      return Option.isSome(current) ? invalid(current.value.state, "incomplete") : withToken
    }
    case "activate_subscription": {
      if (Option.isNone(current)) {
        return invalid("missing", "active")
      }
      const found = current.value
      if (found.state !== "incomplete") {
        return invalid(found.state, "active")
      }
      return activate(found, command)
    }
    case "renew_subscription": {
      if (Option.isNone(current)) {
        return invalid("missing", "active")
      }
      const found = current.value
      if (found.state === "canceling") {
        return invalid(found.state, "ended")
      }
      if (!renewable.has(found.state)) {
        return invalid(found.state, "active")
      }
      return renew(found, command)
    }
    case "miss_renewal": {
      if (Option.isNone(current)) {
        return invalid("missing", "past_due")
      }
      const found = current.value
      if (!renewable.has(found.state)) {
        return invalid(found.state, "past_due")
      }
      return miss(found, command)
    }
    case "cancel_subscription": {
      if (Option.isNone(current)) {
        return invalid("missing", "canceling")
      }
      const found = current.value
      if (found.state === "ended") {
        return invalid(found.state, "canceling")
      }
      return {
        ...found,
        state: "canceling",
        cancelAtPeriodEnd: true,
        updatedAt: command.at
      }
    }
    case "end_subscription": {
      if (Option.isNone(current)) {
        return invalid("missing", "ended")
      }
      const found = current.value
      return { ...found, state: "ended", updatedAt: command.at }
    }
  }
}

export const isRenewable = (state: SubscriptionState): boolean => renewable.has(state)
