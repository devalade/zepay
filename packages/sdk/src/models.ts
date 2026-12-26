import type { Fields, Metadata } from "./fields.ts"

/** Known values complete in the editor; a value added to the API later still reads. */
type OneOf<Known extends string> = Known | (string & Record<never, never>)

export type Mode = "test" | "live"

export type KnownCurrency =
  "NGN" | "GHS" | "KES" | "ZAR" | "XOF" | "XAF" | "RWF" | "UGX" | "ZMW" | "EUR" | "USD" | "GBP" | "JPY" | "KWD"

export type Currency = OneOf<KnownCurrency>

export type MobileMoneyNetwork = OneOf<
  "mtn" | "orange" | "mpesa" | "moov" | "wave" | "celtiis" | "togocom" | "free" | "airtel"
>

export type DeclineCode = OneOf<
  | "insufficient_funds"
  | "do_not_honor"
  | "expired_card"
  | "incorrect_cvc"
  | "fraud_suspected"
  | "authentication_required"
  | "card_not_supported"
  | "currency_not_supported"
  | "limit_exceeded"
  | "lost_or_stolen"
  | "processing_error"
  | "generic_decline"
>

/** A person in your app, by your own ID for them. */
export interface User {
  readonly id: string
  readonly email: string | undefined
}

export interface Checkout {
  readonly id: string
  /** Send your user here. */
  readonly url: string
  readonly expiresAt: Date
}

export interface AccessProduct {
  readonly productId: string
  /** The name your code calls it by, if it has one. */
  readonly key: string | undefined
  readonly name: string
  readonly kind: OneOf<"purchase" | "subscription">
  readonly since: Date
  /** When a subscription stops giving access unless it is paid again. */
  readonly until: Date | undefined
}

export interface Access<Name extends string = string> {
  readonly userId: string
  /** One entry for each product this user can use now. */
  readonly products: ReadonlyArray<AccessProduct>
  /** Can this user use this product now? Say its name in your zepay.config file, or its ID. */
  readonly has: (product: Name) => boolean
}

export type PaymentState = OneOf<
  | "requires_payment_method"
  | "requires_confirmation"
  | "processing"
  | "requires_action"
  | "requires_capture"
  | "partially_captured"
  | "recovering"
  | "succeeded"
  | "failed"
  | "canceled"
>

export interface PaymentMethod {
  readonly type: OneOf<"card" | "mobile_money" | "bank_transfer" | "wallet_redirect">
  /** For mobile money. */
  readonly network: MobileMoneyNetwork | undefined
  /** For mobile money. */
  readonly phoneNumber: string | undefined
}

export interface Payment {
  readonly id: string
  readonly state: PaymentState
  /** In the currency's smallest unit: 1050 is EUR 10.50, and 1050 is XOF 1,050. */
  readonly amount: number
  readonly currency: Currency
  /** How much of `amount` was given back. */
  readonly refunded: number
  /** Who paid, when your app made the checkout. */
  readonly user: User | undefined
  /** The email the shopper gave. */
  readonly email: string | undefined
  readonly productId: string | undefined
  readonly priceId: string | undefined
  readonly subscriptionId: string | undefined
  readonly method: PaymentMethod | undefined
  /** Why the last try was refused. */
  readonly declineCode: DeclineCode | undefined
  readonly description: string | undefined
  readonly metadata: Metadata
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface Refund {
  readonly id: string
  readonly paymentId: string
  readonly state: OneOf<"pending" | "succeeded" | "failed">
  readonly amount: number
  readonly currency: Currency
  readonly reason: string | undefined
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface Money {
  readonly amount: number
  readonly currency: Currency
}

export type Interval = OneOf<"month" | "year">

export interface Price {
  readonly id: string
  /** The name your code calls it by, if it has one. */
  readonly key: string | undefined
  readonly productId: string
  /** How often it is paid. Absent for a price paid once. */
  readonly interval: Interval | undefined
  /** In the price's main currency. */
  readonly amount: number
  readonly currency: Currency
  /** The amount in every currency you set, the main one included. */
  readonly amounts: ReadonlyArray<Money>
  readonly active: boolean
  readonly createdAt: Date
}

export interface Product {
  readonly id: string
  /** The name your code calls it by, if it has one. */
  readonly key: string | undefined
  readonly name: string
  readonly description: string | undefined
  readonly imageUrl: string | undefined
  readonly active: boolean
  readonly prices: ReadonlyArray<Price>
  readonly createdAt: Date
}

export interface Subscription {
  readonly id: string
  readonly state: OneOf<"incomplete" | "active" | "past_due" | "canceling" | "ended">
  readonly productId: string
  readonly priceId: string
  readonly email: string
  readonly amount: number
  readonly currency: Currency
  readonly interval: Interval
  readonly currentPeriodStart: Date
  /** Paid until then. */
  readonly currentPeriodEnd: Date
  /** After a missed renewal, the last moment it can still be paid. */
  readonly graceEndsAt: Date | undefined
  readonly createdAt: Date
}

export interface SubscriptionPayment {
  readonly paymentId: string
  readonly state: PaymentState
  readonly amount: number
  readonly currency: Currency
  readonly createdAt: Date
}

export interface SubscriptionDetail extends Subscription {
  readonly productName: string
  /** Newest first, the first payment included. */
  readonly payments: ReadonlyArray<SubscriptionPayment>
}

export interface Recipient {
  readonly phoneNumber: string
  readonly network: MobileMoneyNetwork
  /** Two letters, like BJ or CI. */
  readonly country: string
  readonly name?: string | undefined
}

export interface Payout {
  readonly id: string
  readonly state: OneOf<"pending" | "processing" | "succeeded" | "failed">
  readonly amount: number
  readonly currency: Currency
  readonly recipient: Recipient
  readonly reason: string | undefined
  /** Why the provider refused it. */
  readonly failureReason: string | undefined
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface Mismatch {
  readonly id: string
  /** The day compared, like 2026-12-26. */
  readonly day: string
  readonly kind: OneOf<"status_differs" | "amount_differs" | "fee_differs" | "missing_at_provider" | "missing_in_zepay">
  readonly subject: OneOf<"payin" | "payout" | "refund">
  readonly reference: string
  readonly paymentId: string | undefined
  readonly refundId: string | undefined
}

const moneyOf = (fields: Fields): Money => ({ amount: fields.amount("amount"), currency: fields.text("currency") })

const filled = (value: string | undefined): string | undefined => (value === "" ? undefined : value)

export const readUser = (fields: Fields): User => ({ id: fields.text("id"), email: fields.maybeText("email") })

export const readCheckout = (fields: Fields): Checkout => ({
  id: fields.text("id"),
  url: fields.text("url"),
  expiresAt: fields.date("expiresAt")
})

export const readAccess = (fields: Fields): Access => {
  const products = fields.list("products", (item) => ({
    productId: item.text("productId"),
    key: item.maybeText("key"),
    name: item.text("name"),
    kind: item.text("kind"),
    since: item.date("since"),
    until: item.maybeDate("until")
  }))
  const usable = new Set(products.flatMap(({ productId, key }) => (key === undefined ? [productId] : [productId, key])))
  return { userId: fields.text("userId"), products, has: (product) => usable.has(product) }
}

const readMethod = (fields: Fields): PaymentMethod => {
  const type = fields.text("_tag")
  return type === "mobile_money"
    ? { type, network: fields.text("provider"), phoneNumber: fields.text("phoneNumber") }
    : { type, network: undefined, phoneNumber: undefined }
}

export const readPayment = (fields: Fields): Payment => {
  const metadata = fields.child("metadata").texts()
  const email = filled(metadata["subscriber_email"])
  const userId = filled(metadata["user_id"]?.trim())
  const declines = fields.list("attempts", (attempt) => attempt.maybeChild("error")?.maybeText("declineCode"))
  return {
    id: fields.text("id"),
    state: fields.text("state"),
    ...moneyOf(fields.child("amount")),
    refunded: fields.maybeChild("refunded")?.amount("amount") ?? 0,
    user: userId === undefined ? undefined : { id: userId, email },
    email,
    productId: filled(metadata["product_id"]),
    priceId: filled(metadata["price_id"]),
    subscriptionId: filled(metadata["subscription_id"]),
    method: fields.maybeChild("paymentMethod") === undefined ? undefined : readMethod(fields.child("paymentMethod")),
    declineCode: declines.at(-1),
    description: fields.maybeText("description"),
    metadata,
    createdAt: fields.date("createdAt"),
    updatedAt: fields.date("updatedAt")
  }
}

export const readRefund = (fields: Fields): Refund => ({
  id: fields.text("id"),
  paymentId: fields.text("intentId"),
  state: fields.text("state"),
  ...moneyOf(fields.child("amount")),
  reason: fields.maybeText("reason"),
  createdAt: fields.date("createdAt"),
  updatedAt: fields.date("updatedAt")
})

export const readPrice = (fields: Fields): Price => {
  const amounts = fields.list("currencyPrices", (item) => moneyOf(item.child("amount")))
  const currency = fields.text("mainCurrency")
  return {
    id: fields.text("id"),
    key: fields.maybeText("key"),
    productId: fields.text("productId"),
    interval: fields.maybeText("interval"),
    amount: amounts.find((entry) => entry.currency === currency)?.amount ?? 0,
    currency,
    amounts,
    active: fields.flag("active"),
    createdAt: fields.date("createdAt")
  }
}

/** A product that was just made has no `prices` in the API's answer yet. */
export const readNewProduct = (fields: Fields): Omit<Product, "prices"> => ({
  id: fields.text("id"),
  key: fields.maybeText("key"),
  name: fields.text("name"),
  description: fields.maybeText("description"),
  imageUrl: fields.maybeText("imageUrl"),
  active: fields.flag("active"),
  createdAt: fields.date("createdAt")
})

export const readProduct = (fields: Fields): Product => ({
  ...readNewProduct(fields),
  prices: fields.list("prices", readPrice)
})

export const readSubscription = (fields: Fields): Subscription => ({
  id: fields.text("id"),
  state: fields.text("state"),
  productId: fields.text("productId"),
  priceId: fields.text("priceId"),
  email: fields.text("subscriberEmail"),
  ...moneyOf(fields.child("amount")),
  interval: fields.text("interval"),
  currentPeriodStart: fields.date("currentPeriodStart"),
  currentPeriodEnd: fields.date("currentPeriodEnd"),
  graceEndsAt: fields.maybeDate("graceEndsAt"),
  createdAt: fields.date("createdAt")
})

export const readSubscriptionDetail = (fields: Fields): SubscriptionDetail => {
  const subscription = fields.child("subscription")
  return {
    ...readSubscription(subscription),
    productName: subscription.child("product").text("name"),
    payments: fields.list("payments", (item) => ({
      paymentId: item.text("paymentId"),
      state: item.text("state"),
      ...moneyOf(item.child("amount")),
      createdAt: item.date("createdAt")
    }))
  }
}

export const readPayout = (fields: Fields): Payout => {
  const recipient = fields.child("recipient")
  return {
    id: fields.text("id"),
    state: fields.text("state"),
    ...moneyOf(fields.child("amount")),
    recipient: {
      phoneNumber: recipient.text("phoneNumber"),
      network: recipient.text("network"),
      country: recipient.text("country"),
      name: recipient.maybeText("name")
    },
    reason: fields.maybeText("reason"),
    failureReason: fields.maybeText("failureReason"),
    createdAt: fields.date("createdAt"),
    updatedAt: fields.date("updatedAt")
  }
}

export const readMismatch = (fields: Fields): Mismatch => ({
  id: fields.text("id"),
  day: fields.text("day"),
  kind: fields.text("kind"),
  subject: fields.text("subject"),
  reference: fields.text("reference"),
  paymentId: fields.maybeText("paymentId"),
  refundId: fields.maybeText("refundId")
})
