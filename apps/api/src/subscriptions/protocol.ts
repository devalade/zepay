import { Schema } from "effect"
import {
  MerchantId,
  Money,
  PaymentId,
  PriceId,
  PriceInterval,
  ProductId,
  SubscriptionId,
  SubscriptionMethodKind,
  SubscriptionRecord,
  RenewalReminderKind,
  Timestamp,
  TokenId
} from "@zepay/domain"

const at = { at: Timestamp } as const

export const SubscriptionCommandSchema = Schema.Union([
  Schema.TaggedStruct("start", {
    subscriptionId: SubscriptionId,
    merchantId: MerchantId,
    productId: ProductId,
    priceId: PriceId,
    subscriberEmail: Schema.String,
    amount: Money,
    interval: PriceInterval,
    methodKind: SubscriptionMethodKind,
    cardToken: Schema.optionalKey(TokenId),
    paymentId: PaymentId,
    ...at
  }),
  Schema.TaggedStruct("renew", {
    paymentId: PaymentId,
    ...at
  }),
  Schema.TaggedStruct("miss", {
    attempt: Schema.Int,
    state: Schema.Literals(["declined", "awaiting_payment"]),
    paymentId: Schema.optionalKey(PaymentId),
    errorCode: Schema.optionalKey(Schema.String),
    ...at
  }),
  Schema.TaggedStruct("cancel", { ...at }),
  Schema.TaggedStruct("end", { ...at }),
  Schema.TaggedStruct("reminder", {
    periodIndex: Schema.Int,
    kind: RenewalReminderKind,
    ...at
  }),
  Schema.TaggedStruct("get", {})
])

export type SubscriptionCommand = typeof SubscriptionCommandSchema.Type

const codecRecord = Schema.toCodecJson(SubscriptionRecord)

export const encodeRecord = (record: SubscriptionRecord): string =>
  JSON.stringify(Schema.encodeSync(codecRecord)(record))

export const decodeRecord = (json: string): SubscriptionRecord =>
  Schema.decodeUnknownSync(codecRecord)(JSON.parse(json))

export const SubscriptionResultSchema = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), record: SubscriptionRecord }),
  Schema.Struct({ ok: Schema.Literal(false), error: Schema.String })
])

export type SubscriptionResult = typeof SubscriptionResultSchema.Type

export interface SubscriptionStub {
  execute(command: string): Promise<string>
}
