import { Payout, PayoutId, PayoutState } from "@zepay/domain"
import { PayoutCounts, PayoutPage } from "@zepay/api-spec"
import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"
import { PayoutsTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

const ListArgs = Schema.Struct({
  limit: Schema.Int,
  state: Schema.optionalKey(PayoutState)
})

export class ListPayouts extends Query.Service<ListPayouts>()("dashboard/ListPayouts", {
  args: ListArgs,
  success: PayoutPage,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [PayoutsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ limit, state }) =>
        zepay.payouts.list(state === undefined ? { limit } : { limit, state })
    })
  )
}

export class GetPayoutCounts extends Query.Service<GetPayoutCounts>()("dashboard/GetPayoutCounts", {
  success: PayoutCounts,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [PayoutsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return () => zepay.payouts.counts()
    })
  )
}

export class GetPayout extends Query.Service<GetPayout>()("dashboard/GetPayout", {
  args: { id: PayoutId },
  success: Payout,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [PayoutsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id }) => zepay.payouts.get(id)
    })
  )
}
