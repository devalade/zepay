import { Effect, Schema } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentKeyMode, CurrentMerchant, ZepayApi } from "@zepay/api-spec"
import type { CheckoutSessionView } from "@zepay/api-spec"
import {
  CheckoutSessionId as CheckoutSessionIdSchema,
  IdempotencyConflict,
  IdGenerator,
  PaymentId as PaymentIdSchema,
  PaymentMethod as PaymentMethodSchema,
  PaymentNotFound,
  Timestamp as TimestampSchema,
  Unauthorized
} from "@zepay/domain"
import type { CheckoutSessionId, DomainError, MerchantId, PaymentId, PaymentIntent } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { findCheckoutSession, findCheckoutSessionByKey, insertCheckoutSession } from "../db/checkout-sessions.ts"
import type { CheckoutSessionRow } from "../db/checkout-sessions.ts"
import { intentOf, requestHash, send } from "../payments/client.ts"
import { nowIso } from "../time.ts"
import { failWire } from "./auth.ts"
import { originOf } from "./origin.ts"
import { settleSubscriptionPayment } from "../subscriptions/service.ts"

// An hour is long enough for a customer to finish a payment and short enough
// that a link left in an inbox stops working.
const sessionLifetimeMs = 60 * 60 * 1000

const run = <A, R>(effect: Effect.Effect<A, DomainError, R>) =>
  effect.pipe(Effect.catch((error) => failWire(error)))

const decodeSessionId = Schema.decodeUnknownSync(CheckoutSessionIdSchema)
const decodePaymentId = Schema.decodeUnknownSync(PaymentIdSchema)
const decodeTimestamp = Schema.decodeUnknownSync(TimestampSchema)
const encodePaymentMethod = Schema.encodeSync(PaymentMethodSchema)

export const expiresAtOf = (createdAt: string): string =>
  new Date(Date.parse(createdAt) + sessionLifetimeMs).toISOString()

// `HttpServerRequest.url` is the path without the host, so the public origin
// comes from the request's own host header. Without one, the merchant gets the
// path and prepends its site origin.
export const checkoutUrlOf = (origin: string | undefined, id: string): string =>
  origin === undefined ? `/checkout/?session=${id}` : `${origin}/checkout/?session=${id}`

// The session id is the page's capability: an unknown or expired id is refused
// as `Unauthorized`, the same answer a bad key gets, so a stranger cannot tell
// a real session from a made-up one.
const openSession = (db: D1Database, id: CheckoutSessionId): Effect.Effect<CheckoutSessionRow, Unauthorized> =>
  Effect.gen(function* () {
    const row = yield* findCheckoutSession(db, id)
    const at = yield* nowIso
    if (row === undefined || Date.parse(row.expires_at) <= Date.parse(at)) {
      return yield* Effect.fail(new Unauthorized())
    }
    return row
  })

const paymentOf = (env: Env, paymentId: PaymentId): Effect.Effect<PaymentIntent, DomainError> =>
  send(env, paymentId, { _tag: "get", paymentId }).pipe(
    Effect.flatMap(intentOf),
    Effect.catchTag("PaymentNotFound", () => Effect.fail(new Unauthorized()))
  )

const viewOf = (row: CheckoutSessionRow, payment: PaymentIntent, origin: string | undefined): CheckoutSessionView => ({
  session: {
    id: decodeSessionId(row.id),
    paymentId: decodePaymentId(row.payment_id),
    checkoutUrl: checkoutUrlOf(origin, row.id),
    createdAt: decodeTimestamp(row.created_at),
    expiresAt: decodeTimestamp(row.expires_at)
  },
  payment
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
  handlers
    .handle("create", ({ headers, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const keyMode = yield* CurrentKeyMode
          const ids = yield* IdGenerator
          const request = yield* HttpServerRequest.HttpServerRequest
          const payment = yield* intentOf(
            yield* send(env, payload.paymentId, { _tag: "get", paymentId: payload.paymentId })
          )
          if (payment.merchantId !== merchantId) {
            return yield* Effect.fail(new PaymentNotFound({ paymentId: payload.paymentId }))
          }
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
          return viewOf(stored, payment, originOf(request))
        })
      )
    )
    .handle("get", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const request = yield* HttpServerRequest.HttpServerRequest
          const row = yield* openSession(env.DB, params.id)
          const payment = yield* paymentOf(env, decodePaymentId(row.payment_id))
          if (payment.merchantId !== row.merchant_id) {
            return yield* Effect.fail(new Unauthorized())
          }
          return viewOf(row, payment, originOf(request))
        })
      )
    )
    .handle("confirm", ({ headers, params, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const row = yield* openSession(env.DB, params.id)
          const paymentId = decodePaymentId(row.payment_id)
          const current = yield* paymentOf(env, paymentId)
          if (current.merchantId !== row.merchant_id) {
            return yield* Effect.fail(new Unauthorized())
          }
          const at = yield* nowIso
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
          return intent
        })
      )
    )
)
