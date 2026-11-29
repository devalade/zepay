import { SubscriptionCounts, SubscriptionDetail, SubscriptionPage } from "@zepay/api-spec"
import { SubscriptionId } from "@zepay/domain"
import type { Subscription } from "@zepay/domain"
import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"
import { SubscriptionsTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export class ListSubscriptions extends Query.Service<ListSubscriptions>()("dashboard/ListSubscriptions", {
  args: Schema.Struct({
    state: Schema.optional(Schema.Literals(["active", "past_due", "canceling", "ended"])),
    limit: Schema.optional(Schema.Int)
  }),
  success: SubscriptionPage,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [SubscriptionsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return (query) =>
        zepay.subscriptions.list({
          ...(query.state === undefined ? undefined : { state: query.state }),
          ...(query.limit === undefined ? undefined : { limit: query.limit })
        })
    })
  )
}

export class GetSubscriptionCounts extends Query.Service<GetSubscriptionCounts>()(
  "dashboard/GetSubscriptionCounts",
  {
    args: {},
    success: SubscriptionCounts,
    error: ZepayFailure,
    staleTime: "10 seconds",
    tags: [SubscriptionsTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return () => zepay.subscriptions.counts()
    })
  )
}

export class GetSubscription extends Query.Service<GetSubscription>()("dashboard/GetSubscription", {
  args: { id: SubscriptionId },
  success: SubscriptionDetail,
  error: ZepayFailure,
  staleTime: "5 seconds",
  tags: [SubscriptionsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id }) => zepay.subscriptions.get(id)
    })
  )
}

export const subscriptionStateOf = (subscription: Subscription): string => {
  switch (subscription.state) {
    case "incomplete":
      return "Incomplete"
    case "active":
      return "Active"
    case "past_due":
      return "Past due"
    case "canceling":
      return "Canceling"
    case "ended":
      return "Ended"
  }
}

export type SubscriptionTab = "active" | "past_due" | "canceling" | "ended"
