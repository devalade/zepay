import { Refund, RefundId } from "@zepay/domain"
import { Query } from "@effect/ui"
import { Effect } from "effect"
import { RefundsTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export class GetRefund extends Query.Service<GetRefund>()("dashboard/GetRefund", {
  args: { id: RefundId },
  success: Refund,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [RefundsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id }) => zepay.refunds.get(id)
    })
  )
}
