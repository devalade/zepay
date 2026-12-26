import { Effect, Schema } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentKeyMode, CurrentMerchant, ZepayApi } from "@zepay/api-spec"
import type { Checkout, CheckoutCreateRequest } from "@zepay/api-spec"
import { CheckoutId, IdGenerator, IdempotencyConflict, ProductNotFound, Timestamp } from "@zepay/domain"
import { findProduct, priceRowsOf } from "../db/catalog.ts"
import { findCheckoutByKey, insertCheckout } from "../db/checkouts.ts"
import type { CheckoutRow } from "../db/checkouts.ts"
import { Bindings } from "../env.ts"
import { requestHash } from "../payments/client.ts"
import { checkoutExpiresAt, checkoutShopperOf, invalidField } from "../selling/checkouts.ts"
import { nowIso } from "../time.ts"
import { originOf } from "./origin.ts"
import { run } from "./payments.ts"

const decodeCheckoutId = Schema.decodeUnknownSync(CheckoutId)
const decodeTimestamp = Schema.decodeUnknownSync(Timestamp)

const viewOf = (row: CheckoutRow, origin: string | undefined): Checkout => ({
  id: decodeCheckoutId(row.id),
  url: `${origin ?? ""}/p/${row.product_id}?checkout=${row.id}`,
  expiresAt: decodeTimestamp(row.expires_at)
})

const sellableProduct = (db: D1Database, request: CheckoutCreateRequest) =>
  Effect.gen(function* () {
    const merchantId = yield* CurrentMerchant
    const product = yield* findProduct(db, merchantId, request.productId)
    if (product === undefined) {
      return yield* Effect.fail(new ProductNotFound({ productId: request.productId }))
    }
    if (product.active !== 1) {
      return yield* Effect.fail(invalidField(["productId"], "is archived; make it active or use another product"))
    }
    const prices = (yield* priceRowsOf(db, request.productId)).filter((price) => price.active === 1)
    if (prices.length === 0) {
      return yield* Effect.fail(invalidField(["productId"], "has no active price; add one first"))
    }
    if (request.priceId !== undefined && !prices.some((price) => price.id === request.priceId)) {
      return yield* Effect.fail(
        invalidField(["priceId"], "is not an active price of this product; use one of its prices or leave it out")
      )
    }
    return product
  })

export const CheckoutsLive = HttpApiBuilder.group(ZepayApi, "checkouts", (handlers) =>
  handlers.handle("create", ({ headers, payload }) =>
    run(
      Effect.gen(function* () {
        const env = yield* Bindings
        const merchantId = yield* CurrentMerchant
        const keyMode = yield* CurrentKeyMode
        const ids = yield* IdGenerator
        const origin = originOf(yield* HttpServerRequest.HttpServerRequest)
        const key = headers["Idempotency-Key"]
        const hash = yield* requestHash(`checkout:${keyMode}:${JSON.stringify(payload)}`)

        const replay = (held: CheckoutRow) =>
          held.request_hash === hash
            ? Effect.succeed(viewOf(held, origin))
            : Effect.fail(new IdempotencyConflict({ key }))

        const stored = yield* findCheckoutByKey(env.DB, merchantId, key)
        if (stored !== undefined) {
          return yield* replay(stored)
        }
        const shopper = yield* checkoutShopperOf(payload)
        const product = yield* sellableProduct(env.DB, payload)
        const createdAt = yield* nowIso
        const row: CheckoutRow = {
          id: yield* ids.checkoutId(),
          merchant_id: merchantId,
          product_id: product.id,
          price_id: payload.priceId ?? null,
          user_id: shopper.userId,
          email: shopper.email,
          return_url: shopper.returnUrl,
          key_mode: keyMode,
          idempotency_key: key,
          request_hash: hash,
          created_at: createdAt,
          expires_at: checkoutExpiresAt(createdAt)
        }
        if (yield* insertCheckout(env.DB, row)) {
          return viewOf(row, origin)
        }
        const winner = yield* findCheckoutByKey(env.DB, merchantId, key)
        if (winner === undefined) {
          return yield* Effect.die(new Error(`checkout ${key} is missing after a lost insert`))
        }
        return yield* replay(winner)
      })
    )
  )
)
