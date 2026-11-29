import { ErrorTaxonomyResponse } from "@zepay/api-spec"
import { Query } from "@effect/ui"
import { Effect } from "effect"
import { TaxonomyTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export class GetTaxonomy extends Query.Service<GetTaxonomy>()("dashboard/GetTaxonomy", {
  success: ErrorTaxonomyResponse,
  error: ZepayFailure,
  staleTime: "5 minutes",
  tags: [TaxonomyTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return () => zepay.errors.taxonomy()
    })
  )
}
