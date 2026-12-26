import { Effect, Schema } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentKeyMode, CurrentMerchant, ZepayApi } from "@zepay/api-spec"
import type { Checkout, CheckoutCreateRequest } from "@zepay/api-spec"
import { CheckoutId, IdGenerator, IdempotencyConflict, ProductId, Timestamp } from "@zepay/domain"
import { decodeProductId, findProductByKey, priceRowsOf } from "../db/catalog.ts"
import { findCheckoutByKey, insertCheckout } from "../db/checkouts.ts"
import type { CheckoutRow } from "../db/checkouts.ts"
import { Bindings } from "../env.ts"
import { requestHash } from "../payments/client.ts"
import { checkoutExpiresAt, checkoutShopperOf, invalidField } from "../selling/checkouts.ts"
import { productHere } from "../selling/here.ts"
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

const isProductId = Schema.is(ProductId)

/** Finds what the request names, by ID or by key, in the mode it is made in. */
const sellableOf = (db: D1Database, request: CheckoutCreateRequest) =>
  Effect.gen(function* () {
    const mode = yield* CurrentKeyMode
    const [name = "", namedPrice] = request.productId.split(".", 2)
    const product = isProductId(request.productId)
      ? yield* productHere(db, request.productId)
      : yield* findProductByKey(db, yield* CurrentMerchant, mode, name)
    if (product === undefined) {
      return yield* Effect.fail(
        invalidField(["productId"], `no ${mode} product has the key "${name}"; check its spelling, or push it first`)
      )
    }
    if (product.active !== 1) {
      return yield* Effect.fail(invalidField(["productId"], "is archived; make it active or use another product"))
    }
    const prices = (yield* priceRowsOf(db, decodeProductId(product.id))).filter((price) => price.active === 1)
    if (prices.length === 0) {
      return yield* Effect.fail(invalidField(["productId"], "has no active price; add one first"))
    }
    const wanted = request.priceId ?? namedPrice
    const price = prices.find((candidate) => candidate.id === wanted || candidate.key === wanted)
    if (wanted !== undefined && price === undefined) {
      return yield* Effect.fail(
        invalidField(["priceId"], "is not an active price of this product; use one of its prices or leave it out")
      )
    }
    return { productId: product.id, priceId: price?.id ?? null }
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
        const sold = yield* sellableOf(env.DB, payload)
        const createdAt = yield* nowIso
        const row: CheckoutRow = {
          id: yield* ids.checkoutId(),
          merchant_id: merchantId,
          product_id: sold.productId,
          price_id: sold.priceId,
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
