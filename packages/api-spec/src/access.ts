import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { ProductId, Timestamp } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { writeErrors } from "./errors.ts"

export const AccessKind = Schema.Literals(["purchase", "subscription"])

export type AccessKind = typeof AccessKind.Type

export const AccessProduct = Schema.Struct({
  productId: ProductId,
  key: Schema.optionalKey(Schema.String),
  name: Schema.String,
  kind: AccessKind,
  since: Timestamp,
  /** When a subscription stops giving access unless it is paid again. */
  until: Schema.optionalKey(Timestamp)
})

export type AccessProduct = typeof AccessProduct.Type

export const Access = Schema.Struct({
  userId: Schema.String,
  /** One entry for each product the user can use now. */
  products: Schema.Array(AccessProduct)
})

export type Access = typeof Access.Type

export const AccessParams = Schema.Struct({ userId: Schema.String })

export const AccessGroup = HttpApiGroup.make("access")
  .add(
    HttpApiEndpoint.get("get", "/access/:userId", {
      params: AccessParams,
      success: Access,
      error: writeErrors
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
