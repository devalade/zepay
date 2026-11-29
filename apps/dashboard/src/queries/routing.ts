import { RoutingConfig } from "@zepay/api-spec"
import { Query } from "@effect/ui"
import { Effect } from "effect"
import { RoutingTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export class GetRoutingConfig extends Query.Service<GetRoutingConfig>()("dashboard/GetRoutingConfig", {
  success: RoutingConfig,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [RoutingTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return () => zepay.routing.get()
    })
  )
}
