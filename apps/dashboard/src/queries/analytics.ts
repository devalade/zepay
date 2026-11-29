import { AnalyticsOverview, AnalyticsOverviewQuery } from "@zepay/api-spec"
import { Query } from "@effect/ui"
import { Effect } from "effect"
import { AnalyticsTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export class GetOverview extends Query.Service<GetOverview>()("dashboard/GetOverview", {
  args: AnalyticsOverviewQuery,
  success: AnalyticsOverview,
  error: ZepayFailure,
  staleTime: "30 seconds",
  tags: [AnalyticsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return (query) => zepay.analytics.overview(query)
    })
  )
}
