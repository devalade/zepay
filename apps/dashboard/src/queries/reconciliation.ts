import {
  ReconciliationMismatchCountQuery,
  ReconciliationMismatchCounts,
  ReconciliationMismatchPage,
  ReconciliationMismatchesQuery,
  ReconciliationRunPage,
  ReconciliationRunsQuery
} from "@zepay/api-spec"
import { Query } from "@effect/ui"
import { Effect, Option, Schema } from "effect"
import { ReconciliationTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export class ListReconciliationRuns extends Query.Service<ListReconciliationRuns>()(
  "dashboard/ListReconciliationRuns",
  {
    args: ReconciliationRunsQuery,
    success: ReconciliationRunPage,
    error: ZepayFailure,
    staleTime: "10 seconds",
    tags: [ReconciliationTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return (query) => zepay.reconciliation.listRuns(query)
    })
  )
}

export class PageReconciliationMismatches extends Query.InfiniteService<PageReconciliationMismatches>()(
  "dashboard/PageReconciliationMismatches",
  {
    args: ReconciliationMismatchesQuery,
    page: ReconciliationMismatchPage,
    items: (page) => page.data,
    key: (mismatch) => mismatch.id,
    cursor: Schema.String,
    next: (page) =>
      page.hasMore && page.nextCursor !== undefined ? Option.some(page.nextCursor) : Option.none(),
    error: ZepayFailure,
    staleTime: "10 seconds",
    tags: [ReconciliationTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return (query, cursor) =>
        zepay.reconciliation.listMismatches({
          ...query,
          ...(Option.isSome(cursor) ? { cursor: cursor.value } : undefined)
        })
    })
  )
}

export class GetReconciliationMismatchCounts extends Query.Service<GetReconciliationMismatchCounts>()(
  "dashboard/GetReconciliationMismatchCounts",
  {
    args: ReconciliationMismatchCountQuery,
    success: ReconciliationMismatchCounts,
    error: ZepayFailure,
    staleTime: "10 seconds",
    tags: [ReconciliationTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return (query) => zepay.reconciliation.countMismatches(query)
    })
  )
}
