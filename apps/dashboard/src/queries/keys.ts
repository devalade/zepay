import { cursorQuery, SellerApiKeyPage } from "@zepay/api-spec"
import { Query } from "@effect/ui"
import { Effect } from "effect"
import { KeysTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export class ListApiKeys extends Query.Service<ListApiKeys>()("dashboard/ListApiKeys", {
  args: cursorQuery,
  success: SellerApiKeyPage,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [KeysTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return (query) => zepay.apiKeys.list(query)
    })
  )
}
