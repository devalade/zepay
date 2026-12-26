import { Schema } from "effect"
import { MerchantId, ProductId } from "../ids.ts"
import { Timestamp } from "../time.ts"

export const Product = Schema.Struct({
  id: ProductId,
  merchantId: MerchantId,
  /** The name the merchant's own code calls it by. */
  key: Schema.optionalKey(Schema.String),
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
  imageUrl: Schema.optionalKey(Schema.String),
  active: Schema.Boolean,
  createdAt: Timestamp,
  updatedAt: Timestamp
})

export type Product = typeof Product.Type
