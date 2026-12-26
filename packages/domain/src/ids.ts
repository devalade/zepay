import { Clock, Context, Effect, Layer, Random, Schema } from "effect"

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
const ULID_LENGTH = 26
const MAX_TIME = (1n << 48n) - 1n

const isUlid = (value: string): boolean => {
  if (value.length !== ULID_LENGTH) {
    return false
  }
  const first = CROCKFORD.indexOf(value.charAt(0))
  if (first < 0 || first > 7) {
    return false
  }
  for (let index = 1; index < ULID_LENGTH; index += 1) {
    if (CROCKFORD.indexOf(value.charAt(index)) < 0) {
      return false
    }
  }
  return true
}

const encodeUlid = (time: bigint, entropy: bigint): string => {
  const value = (time << 80n) | entropy
  let encoded = ""
  for (let index = 0; index < ULID_LENGTH; index += 1) {
    const shift = BigInt(5 * (ULID_LENGTH - 1 - index))
    encoded += CROCKFORD.charAt(Number((value >> shift) & 31n))
  }
  return encoded
}

export const idPrefixes = [
  "pay_",
  "att_",
  "ref_",
  "mer_",
  "ca_",
  "tok_",
  "evt_",
  "whk_",
  "key_",
  "cs_",
  "prod_",
  "price_",
  "sub_",
  "rcn_",
  "rcm_",
  "po_",
  "chk_"
] as const

export type IdPrefix = (typeof idPrefixes)[number]

const prefixedUlid = (prefix: string) =>
  Schema.makeFilter((value: string) =>
    value.startsWith(prefix) && isUlid(value.slice(prefix.length))
      ? undefined
      : `expected ${prefix} followed by a 26-character ULID`
  )

export const PaymentId = Schema.String.pipe(
  Schema.check(prefixedUlid("pay_")),
  Schema.brand("PaymentId")
)
export type PaymentId = typeof PaymentId.Type

export const AttemptId = Schema.String.pipe(
  Schema.check(prefixedUlid("att_")),
  Schema.brand("AttemptId")
)
export type AttemptId = typeof AttemptId.Type

export const RefundId = Schema.String.pipe(
  Schema.check(prefixedUlid("ref_")),
  Schema.brand("RefundId")
)
export type RefundId = typeof RefundId.Type

export const MerchantId = Schema.String.pipe(
  Schema.check(prefixedUlid("mer_")),
  Schema.brand("MerchantId")
)
export type MerchantId = typeof MerchantId.Type

export const ConnectorAccountId = Schema.String.pipe(
  Schema.check(prefixedUlid("ca_")),
  Schema.brand("ConnectorAccountId")
)
export type ConnectorAccountId = typeof ConnectorAccountId.Type

export const TokenId = Schema.String.pipe(
  Schema.check(prefixedUlid("tok_")),
  Schema.brand("TokenId")
)
export type TokenId = typeof TokenId.Type

export const EventId = Schema.String.pipe(
  Schema.check(prefixedUlid("evt_")),
  Schema.brand("EventId")
)
export type EventId = typeof EventId.Type

export const WebhookId = Schema.String.pipe(
  Schema.check(prefixedUlid("whk_")),
  Schema.brand("WebhookId")
)
export type WebhookId = typeof WebhookId.Type

export const ApiKeyId = Schema.String.pipe(
  Schema.check(prefixedUlid("key_")),
  Schema.brand("ApiKeyId")
)
export type ApiKeyId = typeof ApiKeyId.Type

// A hosted checkout's capability id. It names one payment, it is handed to the
// customer in the checkout URL, and it is the only credential that page holds.
// The ULID's 80 random bits make it unguessable.
export const CheckoutSessionId = Schema.String.pipe(
  Schema.check(prefixedUlid("cs_")),
  Schema.brand("CheckoutSessionId")
)
export type CheckoutSessionId = typeof CheckoutSessionId.Type

// A product offered to one user of the merchant's app. The id travels in the
// payment page's address, so it is as unguessable as a session id.
export const CheckoutId = Schema.String.pipe(
  Schema.check(prefixedUlid("chk_")),
  Schema.brand("CheckoutId")
)
export type CheckoutId = typeof CheckoutId.Type

export const ProductId = Schema.String.pipe(
  Schema.check(prefixedUlid("prod_")),
  Schema.brand("ProductId")
)
export type ProductId = typeof ProductId.Type

export const PriceId = Schema.String.pipe(
  Schema.check(prefixedUlid("price_")),
  Schema.brand("PriceId")
)
export type PriceId = typeof PriceId.Type

export const SubscriptionId = Schema.String.pipe(
  Schema.check(prefixedUlid("sub_")),
  Schema.brand("SubscriptionId")
)
export type SubscriptionId = typeof SubscriptionId.Type

export const ReconciliationRunId = Schema.String.pipe(
  Schema.check(prefixedUlid("rcn_")),
  Schema.brand("ReconciliationRunId")
)
export type ReconciliationRunId = typeof ReconciliationRunId.Type

export const ReconciliationMismatchId = Schema.String.pipe(
  Schema.check(prefixedUlid("rcm_")),
  Schema.brand("ReconciliationMismatchId")
)
export type ReconciliationMismatchId = typeof ReconciliationMismatchId.Type

export const PayoutId = Schema.String.pipe(
  Schema.check(prefixedUlid("po_")),
  Schema.brand("PayoutId")
)
export type PayoutId = typeof PayoutId.Type

export type Id =
  | PaymentId
  | AttemptId
  | RefundId
  | MerchantId
  | ConnectorAccountId
  | TokenId
  | EventId
  | WebhookId
  | ApiKeyId
  | CheckoutSessionId
  | CheckoutId
  | ProductId
  | PriceId
  | SubscriptionId
  | ReconciliationRunId
  | ReconciliationMismatchId
  | PayoutId

const mint = <S extends Schema.Constraint & { readonly "DecodingServices": never }>(
  prefix: string,
  schema: S
): Effect.Effect<S["Type"]> =>
  Effect.gen(function*() {
    const time = yield* Clock.currentTimeMillis
    const high = yield* Random.nextInt
    const middle = yield* Random.nextInt
    const low = yield* Random.nextInt
    const millis = BigInt(time)
    if (millis < 0n || millis > MAX_TIME) {
      return yield* Effect.die(new Error("clock is outside the ULID time range"))
    }
    const entropy = BigInt.asUintN(
      80,
      (BigInt.asUintN(32, BigInt(high)) << 64n) |
        (BigInt.asUintN(32, BigInt(middle)) << 32n) |
        BigInt.asUintN(32, BigInt(low))
    )
    const value = prefix + encodeUlid(millis, entropy)
    return yield* Schema.decodeUnknownEffect(schema)(value).pipe(Effect.orDie)
  })

export interface IdGeneratorShape {
  readonly paymentId: () => Effect.Effect<PaymentId>
  readonly attemptId: () => Effect.Effect<AttemptId>
  readonly refundId: () => Effect.Effect<RefundId>
  readonly merchantId: () => Effect.Effect<MerchantId>
  readonly connectorAccountId: () => Effect.Effect<ConnectorAccountId>
  readonly tokenId: () => Effect.Effect<TokenId>
  readonly eventId: () => Effect.Effect<EventId>
  readonly webhookId: () => Effect.Effect<WebhookId>
  readonly apiKeyId: () => Effect.Effect<ApiKeyId>
  readonly checkoutSessionId: () => Effect.Effect<CheckoutSessionId>
  readonly checkoutId: () => Effect.Effect<CheckoutId>
  readonly productId: () => Effect.Effect<ProductId>
  readonly priceId: () => Effect.Effect<PriceId>
  readonly subscriptionId: () => Effect.Effect<SubscriptionId>
  readonly reconciliationRunId: () => Effect.Effect<ReconciliationRunId>
  readonly reconciliationMismatchId: () => Effect.Effect<ReconciliationMismatchId>
  readonly payoutId: () => Effect.Effect<PayoutId>
}

export class IdGenerator extends Context.Service<IdGenerator, IdGeneratorShape>()(
  "zepay/domain/IdGenerator"
) {
  static readonly layer: Layer.Layer<IdGenerator> = Layer.effect(
    IdGenerator,
    Effect.sync(() =>
      IdGenerator.of({
        paymentId: Effect.fn("IdGenerator.paymentId")(function*(): Effect.fn.Return<PaymentId> {
          return yield* mint("pay_", PaymentId)
        }),
        attemptId: Effect.fn("IdGenerator.attemptId")(function*(): Effect.fn.Return<AttemptId> {
          return yield* mint("att_", AttemptId)
        }),
        refundId: Effect.fn("IdGenerator.refundId")(function*(): Effect.fn.Return<RefundId> {
          return yield* mint("ref_", RefundId)
        }),
        merchantId: Effect.fn("IdGenerator.merchantId")(function*(): Effect.fn.Return<MerchantId> {
          return yield* mint("mer_", MerchantId)
        }),
        connectorAccountId: Effect.fn("IdGenerator.connectorAccountId")(
          function*(): Effect.fn.Return<ConnectorAccountId> {
            return yield* mint("ca_", ConnectorAccountId)
          }
        ),
        tokenId: Effect.fn("IdGenerator.tokenId")(function*(): Effect.fn.Return<TokenId> {
          return yield* mint("tok_", TokenId)
        }),
        eventId: Effect.fn("IdGenerator.eventId")(function*(): Effect.fn.Return<EventId> {
          return yield* mint("evt_", EventId)
        }),
        webhookId: Effect.fn("IdGenerator.webhookId")(function*(): Effect.fn.Return<WebhookId> {
          return yield* mint("whk_", WebhookId)
        }),
        apiKeyId: Effect.fn("IdGenerator.apiKeyId")(function*(): Effect.fn.Return<ApiKeyId> {
          return yield* mint("key_", ApiKeyId)
        }),
        checkoutSessionId: Effect.fn("IdGenerator.checkoutSessionId")(
          function*(): Effect.fn.Return<CheckoutSessionId> {
            return yield* mint("cs_", CheckoutSessionId)
          }
        ),
        checkoutId: Effect.fn("IdGenerator.checkoutId")(function*(): Effect.fn.Return<CheckoutId> {
          return yield* mint("chk_", CheckoutId)
        }),
        productId: Effect.fn("IdGenerator.productId")(function*(): Effect.fn.Return<ProductId> {
          return yield* mint("prod_", ProductId)
        }),
        priceId: Effect.fn("IdGenerator.priceId")(function*(): Effect.fn.Return<PriceId> {
          return yield* mint("price_", PriceId)
        }),
        subscriptionId: Effect.fn("IdGenerator.subscriptionId")(
          function*(): Effect.fn.Return<SubscriptionId> {
            return yield* mint("sub_", SubscriptionId)
          }
        ),
        reconciliationRunId: Effect.fn("IdGenerator.reconciliationRunId")(
          function*(): Effect.fn.Return<ReconciliationRunId> {
            return yield* mint("rcn_", ReconciliationRunId)
          }
        ),
        reconciliationMismatchId: Effect.fn("IdGenerator.reconciliationMismatchId")(
          function*(): Effect.fn.Return<ReconciliationMismatchId> {
            return yield* mint("rcm_", ReconciliationMismatchId)
          }
        ),
        payoutId: Effect.fn("IdGenerator.payoutId")(function*(): Effect.fn.Return<PayoutId> {
          return yield* mint("po_", PayoutId)
        })
      })
    )
  )
}
