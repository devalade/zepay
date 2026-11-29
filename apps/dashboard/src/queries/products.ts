import { ProductPage, PricePage } from "@zepay/api-spec"
import { Product, ProductId } from "@zepay/domain"
import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"
import { ProductsTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export class ListProducts extends Query.Service<ListProducts>()("dashboard/ListProducts", {
  args: Schema.Struct({ limit: Schema.optional(Schema.Int) }),
  success: ProductPage,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [ProductsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return (query) => zepay.products.list(query.limit === undefined ? {} : { limit: query.limit })
    })
  )
}

export class GetProduct extends Query.Service<GetProduct>()("dashboard/GetProduct", {
  args: Schema.Struct({ id: ProductId }),
  success: Product,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [ProductsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id }) => zepay.products.get(id)
    })
  )
}

export class ListPrices extends Query.Service<ListPrices>()("dashboard/ListPrices", {
  args: Schema.Struct({ id: ProductId }),
  success: PricePage,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [ProductsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id }) => zepay.products.listPrices(id, { limit: 100 })
    })
  )
}

