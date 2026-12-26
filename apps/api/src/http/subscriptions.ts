import { Clock, Effect, Option, Schema } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentKeyMode, CurrentMerchant, PaymentCreateRequest, ZepayApi } from "@zepay/api-spec"
import type { PublicCheckout, SubscriberView, SubscriptionCounts, SubscriptionDetail, SubscriptionPage } from "@zepay/api-spec"
import {
  CheckoutSessionId,
  CurrencyCode,
  IdGenerator,
  InvalidSubscriptionTransition,
  PaymentId,
  SubscriptionLinkInvalid,
  SubscriptionNotFound,
  makeMoney
} from "@zepay/domain"
import type { DomainError, SubscriptionRecord } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { nowIso } from "../time.ts"
import { send as sendPayment, requestHash } from "../payments/client.ts"
import { findMerchant } from "../db/merchants.ts"
import { findProduct } from "../db/catalog.ts"
import { findCheckoutSessionByKey, insertCheckoutSession } from "../db/checkout-sessions.ts"
import type { CheckoutSessionRow } from "../db/checkout-sessions.ts"
import { checkoutUrlOf, expiresAtOf } from "./checkout.ts"
import { originOf } from "./origin.ts"
import { run } from "./payments.ts"
import {
  findSubscriptionRow,
  findSubscriptionViewRow,
  subscriptionPaymentOf,
  subscriptionPaymentRows,
  subscriptionViewOf,
  listSubscriptionRows,
  mrrRows,
  periodOf,
  renewalOf,
  subscriptionCountRows,
  subscriptionPeriodsOf,
  subscriptionRenewalsOf
} from "../db/subscriptions.ts"
import { verifySubscriberToken } from "../subscriptions/links.ts"
import { cancelSubscription, readSubscription, renewalTermsOf } from "../subscriptions/service.ts"

const decodePaymentId = Schema.decodeUnknownSync(PaymentId)
const decodeCheckoutSessionId = Schema.decodeUnknownSync(CheckoutSessionId)
const decodeCurrency = Schema.decodeUnknownSync(CurrencyCode)
const encodePaymentCreate = Schema.encodeSync(PaymentCreateRequest)

const page = (rows: ReadonlyArray<SubscriptionPage["data"][number]>, limit: number): SubscriptionPage => {
  const visible = rows.slice(0, limit)
  const last = visible.at(-1)
  return rows.length > limit && last !== undefined
    ? { data: visible, hasMore: true, nextCursor: last.id }
    : { data: visible, hasMore: false }
}

const canPayRenewal = (record: SubscriptionRecord): boolean =>
  record.subscription.methodKind !== "card" &&
  !record.subscription.cancelAtPeriodEnd &&
  (record.subscription.state === "active" || record.subscription.state === "past_due")

const viewOf = (db: D1Database, record: SubscriptionRecord): Effect.Effect<SubscriberView, DomainError> =>
  Effect.gen(function* () {
    const { merchantId, productId } = record.subscription
    const merchant = yield* findMerchant(db, merchantId)
    const product = yield* findProduct(db, merchantId, productId)
    return {
      subscription: record.subscription,
      productName: product?.name ?? "Subscription",
      sellerName: merchant?.name ?? "the seller",
      canPayRenewal: canPayRenewal(record)
    }
  })

const openSubscriber = (
  env: Env,
  token: string
): Effect.Effect<SubscriptionRecord, DomainError> =>
  Effect.gen(function* () {
    const secret = Option.getOrElse(
      Option.fromUndefinedOr(env.VAULT_KEY),
      () => ""
    )
    const now = yield* Clock.currentTimeMillis
    const id = yield* verifySubscriberToken(secret, token, now)
    if (Option.isNone(id)) {
      return yield* Effect.fail(new SubscriptionLinkInvalid())
    }
    return yield* readSubscription(env, id.value).pipe(
      Effect.catchTag("SubscriptionNotFound", () => Effect.fail(new SubscriptionLinkInvalid()))
    )
  })

/**
 * Starts the renewal payment a non-card subscriber must complete. The payment
 * carries the subscription id, so the same settlement hook that activates a
 * first payment also advances the period when this one succeeds.
 */
const startRenewalPayment = (env: Env, record: SubscriptionRecord, requestKey: string) =>
  Effect.gen(function* () {
    const subscription = record.subscription
    const ids = yield* IdGenerator
    const request = yield* HttpServerRequest.HttpServerRequest
    const merchantId = subscription.merchantId
    const { metadata, keyMode } = yield* renewalTermsOf(env, subscription)
    const selection = [subscription.id, subscription.periodIndex, requestKey].join(":")
    const key = `sub_renewal_${yield* requestHash(`sub-renewal:${selection}`)}`
    const hash = yield* requestHash(`sub-renewal-pay:${selection}`)

    const replay = (row: CheckoutSessionRow): PublicCheckout => ({
      checkoutUrl: checkoutUrlOf(originOf(request), row.id),
      paymentId: decodePaymentId(row.payment_id),
      sessionId: decodeCheckoutSessionId(row.id)
    })

    const stored = yield* findCheckoutSessionByKey(env.DB, merchantId, key)
    if (stored !== undefined) {
      return replay(stored)
    }

    const paymentId = yield* ids.paymentId()
    const body = JSON.stringify(
      encodePaymentCreate({
        amount: subscription.amount,
        description: "Subscription renewal",
        metadata
      })
    )
    const at = yield* nowIso
    yield* sendPayment(env, paymentId, {
      _tag: "create",
      paymentId,
      merchantId,
      request: body,
      keyMode,
      idempotencyKey: key,
      requestHash: hash,
      now: at
    })
    const session: CheckoutSessionRow = {
      id: yield* ids.checkoutSessionId(),
      merchant_id: merchantId,
      payment_id: paymentId,
      key_mode: keyMode,
      idempotency_key: key,
      request_hash: hash,
      created_at: at,
      expires_at: expiresAtOf(at)
    }
    yield* insertCheckoutSession(env.DB, session)
    return replay(session)
  })

export const SubscriptionsLive = HttpApiBuilder.group(ZepayApi, "subscriptions", (handlers) =>
  handlers
    .handle("list", ({ query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const limit = query.limit ?? 20
          const rows = yield* listSubscriptionRows(
            env.DB,
            merchantId,
            { ...query, mode: yield* CurrentKeyMode },
            limit + 1
          )
          return page(rows.map(subscriptionViewOf), limit)
        })
      )
    )
    .handle("counts", ({ query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const search = { ...query, mode: yield* CurrentKeyMode }
          const rows = yield* subscriptionCountRows(env.DB, merchantId, search)
          const countOf = (state: string): number =>
            rows.find((row) => row.state === state)?.count ?? 0
          const mrr = yield* mrrRows(env.DB, merchantId, search)
          const first = mrr[0]
          const money =
            first === undefined
              ? makeMoney(0n, "NGN")
              : makeMoney(BigInt(first.amount_minor), decodeCurrency(first.currency))
          const active = countOf("active")
          const pastDue = countOf("past_due")
          const canceling = countOf("canceling")
          const ended = countOf("ended")
          const counts: SubscriptionCounts = {
            all: active + pastDue + canceling + ended,
            active,
            pastDue,
            canceling,
            ended,
            mrr: money
          }
          return counts
        })
      )
    )
    .handle("get", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const row = yield* findSubscriptionViewRow(env.DB, merchantId, yield* CurrentKeyMode, params.id)
          if (row === undefined) {
            return yield* Effect.fail(new SubscriptionNotFound({ subscriptionId: params.id }))
          }
          const periods = yield* subscriptionPeriodsOf(env.DB, params.id)
          const renewals = yield* subscriptionRenewalsOf(env.DB, params.id)
          const payments = yield* subscriptionPaymentRows(env.DB, row)
          return {
            subscription: subscriptionViewOf(row),
            periods: periods.map(periodOf),
            renewals: renewals.map(renewalOf),
            payments: payments.map(subscriptionPaymentOf)
          } satisfies SubscriptionDetail
        })
      )
    )
    .handle("cancel", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const row = yield* findSubscriptionRow(env.DB, merchantId, yield* CurrentKeyMode, params.id)
          if (row === undefined) {
            return yield* Effect.fail(new SubscriptionNotFound({ subscriptionId: params.id }))
          }
          const at = yield* nowIso
          const record = yield* cancelSubscription(env, params.id, at)
          return record.subscription
        })
      )
    )
)

export const PublicSubscriptionsLive = HttpApiBuilder.group(
  ZepayApi,
  "publicSubscriptions",
  (handlers) =>
    handlers
      .handle("get", ({ params }) =>
        run(
          Effect.gen(function* () {
            const env = yield* Bindings
            const record = yield* openSubscriber(env, params.token)
            return yield* viewOf(env.DB, record)
          })
        )
      )
      .handle("cancel", ({ params }) =>
        run(
          Effect.gen(function* () {
            const env = yield* Bindings
            const record = yield* openSubscriber(env, params.token)
            const at = yield* nowIso
            const canceled = yield* cancelSubscription(env, record.subscription.id, at)
            return yield* viewOf(env.DB, canceled)
          })
        )
      )
      .handle("renewal", ({ params, payload }) =>
        run(
          Effect.gen(function* () {
            const env = yield* Bindings
            const record = yield* openSubscriber(env, params.token)
            if (!canPayRenewal(record)) {
              return yield* Effect.fail(
                new InvalidSubscriptionTransition({
                  from: record.subscription.state,
                  to: "active"
                })
              )
            }
            return yield* startRenewalPayment(env, record, payload.requestKey)
          })
        )
      )
)
