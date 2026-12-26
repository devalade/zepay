import { Effect, Option, Schema, Struct } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentKeyMode, CurrentMerchant, ZepayApi } from "@zepay/api-spec"
import type { CheckoutSessionView, CheckoutSummary } from "@zepay/api-spec"
import {
  CheckoutSessionExpired,
  CheckoutSessionId as CheckoutSessionIdSchema,
  CheckoutSessionNotFound,
  IdempotencyConflict,
  IdGenerator,
  MerchantId as MerchantIdSchema,
  PaymentId as PaymentIdSchema,
  PaymentMethod as PaymentMethodSchema,
  PriceId as PriceIdSchema,
  ProductId as ProductIdSchema,
  RateLimited,
  SubscriptionId as SubscriptionIdSchema,
  Timestamp as TimestampSchema,
  makeMoney
} from "@zepay/domain"
import type { CheckoutSessionId, DomainError, MerchantId, PaymentId, PaymentIntent } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { findCheckout } from "../db/checkouts.ts"
import { returnUrlFor } from "../selling/checkouts.ts"
import { findCheckoutSession, findCheckoutSessionByKey, insertCheckoutSession } from "../db/checkout-sessions.ts"
import type { CheckoutSessionRow } from "../db/checkout-sessions.ts"
import { currencyPriceRowsOf, decodeCurrency, findActiveProduct, findPrice, imageRowsOf } from "../db/catalog.ts"
import { findMerchant } from "../db/merchants.ts"
import { bumpAuthAttempt } from "../db/sessions.ts"
import { intentOf, requestHash, send } from "../payments/client.ts"
import { paymentHere } from "../payments/here.ts"
import { nowIso } from "../time.ts"
import { parseCard } from "../vault/card.ts"
import { tokenizeCard } from "../vault/client.ts"
import { failWire } from "./auth.ts"
import { originOf } from "./origin.ts"
import { addressOf, countryOf } from "./visitor.ts"
import { settleSubscriptionPayment } from "../subscriptions/service.ts"
import { periodEndOf } from "@zepay/core"
import { signSubscriberToken, subscriberLinkLifetimeMs } from "../subscriptions/links.ts"

// An hour is long enough for a customer to finish a payment and short enough
// that a link left in an inbox stops working.
const sessionLifetimeMs = 60 * 60 * 1000

// A page polls while the bank thinks, so the window has room for a real
// payment but not for a stranger walking ids.
const checkoutWindowMs = 15 * 60 * 1000
const checkoutSessionLimit = 60

const run = <A, R>(effect: Effect.Effect<A, DomainError, R>) =>
  effect.pipe(Effect.catch((error) => failWire(error)))

const decodeSessionId = Schema.decodeUnknownSync(CheckoutSessionIdSchema)
const decodePaymentId = Schema.decodeUnknownSync(PaymentIdSchema)
const decodeMerchantId = Schema.decodeUnknownSync(MerchantIdSchema)
const decodeTimestamp = Schema.decodeUnknownSync(TimestampSchema)
const encodePaymentMethod = Schema.encodeSync(PaymentMethodSchema)

export const expiresAtOf = (createdAt: string): string =>
  new Date(Date.parse(createdAt) + sessionLifetimeMs).toISOString()

// `HttpServerRequest.url` is the path without the host, so the public origin
// comes from the request's own host header. Without one, the merchant gets the
// path and prepends its site origin.
export const checkoutUrlOf = (origin: string | undefined, id: string): string =>
  origin === undefined ? `/checkout/?session=${id}` : `${origin}/checkout/?session=${id}`

/** Back on the page after a provider's own one, where the page checks the result by itself. */
const returnedUrlOf = (origin: string, id: string): string => `${checkoutUrlOf(origin, id)}&returned=1`

const windowStartOf = (at: string): string =>
  new Date(Math.floor(Date.parse(at) / checkoutWindowMs) * checkoutWindowMs).toISOString()

const limited = (db: D1Database, id: CheckoutSessionId, at: string): Effect.Effect<void, RateLimited> =>
  Effect.gen(function* () {
    const count = yield* bumpAuthAttempt(db, `checkout_session:${id}`, windowStartOf(at))
    if (count > checkoutSessionLimit) {
      return yield* Effect.fail(new RateLimited())
    }
  })

/**
 * A session id is a prefixed ULID: eighty random bits that name exactly one
 * payment. It is the page's only credential, so an unknown id and an expired
 * one are named errors rather than a generic refusal.
 */
const openPublicSession = (
  env: Env,
  id: CheckoutSessionId
): Effect.Effect<{ readonly row: CheckoutSessionRow; readonly at: string }, DomainError> =>
  Effect.gen(function* () {
    const at = yield* nowIso
    const row = yield* findCheckoutSession(env.DB, id)
    if (row === undefined) {
      return yield* Effect.fail(new CheckoutSessionNotFound({ sessionId: id }))
    }
    if (Date.parse(row.expires_at) <= Date.parse(at)) {
      return yield* Effect.fail(new CheckoutSessionExpired({ sessionId: id }))
    }
    yield* limited(env.DB, id, at)
    return { row, at }
  })

/** The page never learns why the fraud check decided what it did: a thief would read it too. */
const forShopper = (payment: PaymentIntent): PaymentIntent => Struct.omit(payment, ["fraud"])

const publicPaymentOf = (
  env: Env,
  sessionId: CheckoutSessionId,
  paymentId: PaymentId
): Effect.Effect<PaymentIntent, DomainError> =>
  send(env, paymentId, { _tag: "get", paymentId }).pipe(
    Effect.flatMap(intentOf),
    Effect.catchTag("PaymentNotFound", () => Effect.fail(new CheckoutSessionNotFound({ sessionId })))
  )

const viewOf = (
  env: Env,
  row: CheckoutSessionRow,
  payment: PaymentIntent,
  origin: string | undefined
): Effect.Effect<CheckoutSessionView> =>
  Effect.gen(function* () {
    const merchantId = decodeMerchantId(row.merchant_id)
    const merchant = yield* findMerchant(env.DB, merchantId)
    const productId = Option.flatMap(
      Option.fromUndefinedOr(payment.metadata["product_id"]),
      Schema.decodeUnknownOption(ProductIdSchema)
    )
    const product = Option.isSome(productId)
      ? yield* findActiveProduct(env.DB, productId.value)
      : undefined
    const priceId = Option.flatMap(
      Option.fromUndefinedOr(payment.metadata["price_id"]),
      Schema.decodeUnknownOption(PriceIdSchema)
    )
    const priceRow = Option.isSome(priceId)
      ? yield* findPrice(env.DB, merchantId, priceId.value)
      : undefined
    const interval: "month" | "year" | undefined =
      priceRow?.interval === "month" ? "month" : priceRow?.interval === "year" ? "year" : undefined
    const convertedFrom = yield* Effect.gen(function* () {
      if (payment.metadata["amount_source"] !== "converted" || !Option.isSome(priceId) || priceRow === undefined) {
        return undefined
      }
      const rows = yield* currencyPriceRowsOf(env.DB, priceId.value)
      const main = rows.find((candidate) => candidate.currency === priceRow.main_currency)
      return main === undefined
        ? undefined
        : makeMoney(BigInt(main.amount_minor), decodeCurrency(priceRow.main_currency))
    })
    const manageUrl = yield* Effect.gen(function* () {
      const subscriptionId = Option.flatMap(
        Option.fromUndefinedOr(payment.metadata["subscription_id"]),
        Schema.decodeUnknownOption(SubscriptionIdSchema)
      )
      if (Option.isNone(subscriptionId)) {
        return undefined
      }
      const at = yield* nowIso
      const token = yield* signSubscriberToken(
        env.VAULT_KEY,
        subscriptionId.value,
        Date.parse(at) + subscriberLinkLifetimeMs
      )
      return `${origin ?? ""}/s/${token}`
    })
    const returnUrl = yield* Effect.gen(function* () {
      const checkoutId = payment.metadata["checkout_id"]
      const checkout = checkoutId === undefined ? undefined : yield* findCheckout(env.DB, checkoutId)
      return checkout?.merchant_id === merchantId && checkout.return_url !== null
        ? returnUrlFor(checkout.return_url, payment.id)
        : undefined
    })
    const email = payment.metadata["subscriber_email"]
    const pictures = Option.isSome(productId) ? yield* imageRowsOf(env.DB, productId.value) : []
    const cover = product?.image_url ?? undefined
    // A product saved before the gallery existed still has its cover alone.
    const images =
      pictures.length > 0 ? pictures.map((row) => row.url) : cover === undefined ? [] : [cover]
    const description = product?.description?.trim() ?? ""
    const rate = payment.metadata["exchange_rate"]?.trim() ?? ""
    const summary: CheckoutSummary = {
      sellerName: merchant?.name ?? "Payment",
      productName: product?.name ?? payment.description ?? "Payment",
      ...(cover === undefined ? undefined : { imageUrl: cover }),
      ...(description === "" ? undefined : { description }),
      ...(images.length === 0 ? undefined : { images }),
      ...(interval === undefined ? undefined : { interval }),
      ...(email === undefined || email === "" ? undefined : { receiptEmail: email }),
      consentedToRecurring: payment.metadata["subscription_consent"] === "true",
      ...(convertedFrom === undefined ? undefined : { convertedFrom }),
      ...(convertedFrom === undefined || rate === "" ? undefined : { convertedRate: rate }),
      ...(interval === undefined ? undefined : { renewsAt: periodEndOf(payment.updatedAt, 1, interval) }),
      ...(manageUrl === undefined ? undefined : { manageUrl }),
      ...(returnUrl === undefined ? undefined : { returnUrl })
    }
    return {
      session: {
        id: decodeSessionId(row.id),
        paymentId: decodePaymentId(row.payment_id),
        checkoutUrl: checkoutUrlOf(origin, row.id),
        createdAt: decodeTimestamp(row.created_at),
        expiresAt: decodeTimestamp(row.expires_at)
      },
      payment,
      summary
    }
  })

const replayedSession = (
  db: D1Database,
  merchantId: MerchantId,
  key: string,
  requestHashValue: string
): Effect.Effect<CheckoutSessionRow, IdempotencyConflict> =>
  Effect.gen(function* () {
    const held = yield* findCheckoutSessionByKey(db, merchantId, key)
    if (held === undefined) {
      return yield* Effect.die(new Error(`checkout session ${key} is missing after a lost insert`))
    }
    if (held.request_hash !== requestHashValue) {
      return yield* Effect.fail(new IdempotencyConflict({ key }))
    }
    return held
  })

export const CheckoutSessionsLive = HttpApiBuilder.group(ZepayApi, "checkoutSessions", (handlers) =>
  handlers.handle("create", ({ headers, payload }) =>
    run(
      Effect.gen(function* () {
        const env = yield* Bindings
        const merchantId = yield* CurrentMerchant
        const keyMode = yield* CurrentKeyMode
        const ids = yield* IdGenerator
        const request = yield* HttpServerRequest.HttpServerRequest
        yield* paymentHere(env, payload.paymentId)
        const payment = yield* intentOf(
          yield* send(env, payload.paymentId, { _tag: "get", paymentId: payload.paymentId })
        )
        const createdAt = yield* nowIso
        const row: CheckoutSessionRow = {
          id: yield* ids.checkoutSessionId(),
          merchant_id: merchantId,
          payment_id: payload.paymentId,
          key_mode: keyMode,
          idempotency_key: headers["Idempotency-Key"],
          request_hash: yield* requestHash(`checkout_session:${payload.paymentId}`),
          created_at: createdAt,
          expires_at: expiresAtOf(createdAt)
        }
        const inserted = yield* insertCheckoutSession(env.DB, row)
        const stored =
          inserted === "created"
            ? row
            : yield* replayedSession(env.DB, merchantId, row.idempotency_key, row.request_hash)
        return yield* viewOf(env, stored, payment, originOf(request))
      })
    )
  )
)

export const PublicCheckoutSessionsLive = HttpApiBuilder.group(
  ZepayApi,
  "publicCheckoutSessions",
  (handlers) =>
    handlers
      .handle("get", ({ params }) =>
        run(
          Effect.gen(function* () {
            const env = yield* Bindings
            const request = yield* HttpServerRequest.HttpServerRequest
            const { row } = yield* openPublicSession(env, params.id)
            const payment = yield* publicPaymentOf(env, params.id, decodePaymentId(row.payment_id))
            if (payment.merchantId !== row.merchant_id) {
              return yield* Effect.fail(new CheckoutSessionNotFound({ sessionId: params.id }))
            }
            return yield* viewOf(env, row, forShopper(payment), originOf(request))
          })
        )
      )
      .handle("cardTokens", ({ params, payload }) =>
        run(
          Effect.gen(function* () {
            const env = yield* Bindings
            const ids = yield* IdGenerator
            const { row, at } = yield* openPublicSession(env, params.id)
            const merchantId = decodeMerchantId(row.merchant_id)
            const card = yield* parseCard(payload.card, at)
            const token = yield* ids.tokenId()
            yield* tokenizeCard(env, { token, merchantId, card, createdAt: at })
            return { id: token }
          })
        )
      )
      .handle("confirm", ({ headers, params, payload }) =>
        run(
          Effect.gen(function* () {
            const env = yield* Bindings
            const request = yield* HttpServerRequest.HttpServerRequest
            const origin = originOf(request)
            const address = addressOf(request)
            const country = countryOf(request)
            const { row, at } = yield* openPublicSession(env, params.id)
            const paymentId = decodePaymentId(row.payment_id)
            const current = yield* publicPaymentOf(env, params.id, paymentId)
            if (current.merchantId !== row.merchant_id) {
              return yield* Effect.fail(new CheckoutSessionNotFound({ sessionId: params.id }))
            }
            const method =
              payload.paymentMethod === undefined
                ? ""
                : JSON.stringify(encodePaymentMethod(payload.paymentMethod))
            if (method !== "" && current.paymentMethod === undefined) {
              yield* send(env, paymentId, {
                _tag: "attach",
                paymentId,
                paymentMethod: method,
                // Its own key: the DO would otherwise replay the attach response
                // for the confirm that follows.
                idempotencyKey: `${headers["Idempotency-Key"]}:attach`,
                requestHash: yield* requestHash(`attach:${paymentId}:${method}`),
                now: at
              })
            }
            const result = yield* send(env, paymentId, {
              _tag: "confirm",
              paymentId,
              keyMode: row.key_mode === "live" ? "live" : "test",
              ...(origin === undefined ? undefined : { returnUrl: returnedUrlOf(origin, row.id) }),
              shopper: {
                ...(address === undefined ? undefined : { address }),
                ...(country === undefined ? undefined : { country })
              },
              idempotencyKey: headers["Idempotency-Key"],
              requestHash: yield* requestHash(`checkout_confirm:${paymentId}:${method}`),
              now: at
            })
            const intent = yield* intentOf(result)
            // A subscription that just paid is settled before the response is
            // sent, so the shopper lands on an active subscription. A failure
            // here must not undo or hide the successful payment.
            yield* settleSubscriptionPayment(env, intent).pipe(
              Effect.catch((error) =>
                Effect.logWarning(`subscription settlement for ${paymentId} failed: ${error._tag}`)
              ),
              Effect.asVoid
            )
            return forShopper(intent)
          })
        )
      )
)
