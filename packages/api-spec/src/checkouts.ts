import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { CheckoutId, Timestamp } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import {
  IdempotencyConflictError,
  ProductNotFoundError,
  ValidationFailedError,
  requestErrors
} from "./errors.ts"
import { IdempotentHeaders } from "./wire.ts"

export const CheckoutCreateRequest = Schema.Struct({
  /** Its ID, its key, or its key and a price's: `pro.monthly`. */
  productId: Schema.String,
  /** The price the page selects first: its ID or its key. */
  priceId: Schema.optionalKey(Schema.String),
  user: Schema.Struct({
    /** The merchant's own ID for the person, 1 to 200 characters. */
    id: Schema.String,
    email: Schema.optionalKey(Schema.String)
  }),
  /** Where the paid page sends the shopper: https, or http on localhost. */
  returnUrl: Schema.optionalKey(Schema.String)
})

export type CheckoutCreateRequest = typeof CheckoutCreateRequest.Type

export const Checkout = Schema.Struct({
  id: CheckoutId,
  url: Schema.String,
  expiresAt: Timestamp
})

export type Checkout = typeof Checkout.Type

export const CheckoutsGroup = HttpApiGroup.make("checkouts")
  .add(
    HttpApiEndpoint.post("create", "/checkouts", {
      headers: IdempotentHeaders,
      payload: CheckoutCreateRequest.pipe(HttpApiSchema.asJson()),
      success: Checkout.pipe(HttpApiSchema.status(201)),
      error: [ValidationFailedError, ProductNotFoundError, IdempotencyConflictError, ...requestErrors]
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
