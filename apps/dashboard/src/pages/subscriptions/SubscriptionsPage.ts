import { Command, Component, Head, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Badge, EmptyState, IdChip, RelativeTime, Section, TabBar } from "@zepay/ui"
import type { TabItem } from "@zepay/ui"
import type { Subscription } from "@zepay/domain"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { formatMoney } from "#domain/money"
import { subscriptionTone } from "#domain/tone"
import { GetSubscriptionCounts, ListSubscriptions, subscriptionStateOf } from "#queries/subscriptions"
import type { SubscriptionTab } from "#queries/subscriptions"
import { AppRoute, SubscriptionsRoute, subscriptionRoute } from "../../routes.ts"
import type { SubscriptionsRouteValue } from "../../routes.ts"

export const SubscriptionsPageMessage = UiSchema.TaggedEnum({
  PickedTab: { value: Schema.String }
})

const tabOf = (value: string | undefined): SubscriptionTab =>
  value === "past_due" || value === "canceling" || value === "ended" ? value : "active"

const patch = (route: SubscriptionsRouteValue, tab: SubscriptionTab) =>
  Router.patchSearch(AppRoute, route, {
    tab: tab === "active" ? undefined : tab
  }).pipe(Command.asNoop)

const labels: Record<SubscriptionTab, string> = {
  active: "Active",
  past_due: "Past due",
  canceling: "Canceling",
  ended: "Ended"
}

export const SubscriptionsPageNoDeps = Html.component({
  name: "SubscriptionsPage",
  props: Schema.Struct({ route: SubscriptionsRoute }),
  model: Schema.Struct({}),
  message: SubscriptionsPageMessage,
  queries: {
    counts: { query: GetSubscriptionCounts, args: () => ({}) },
    subscriptions: {
      query: ListSubscriptions,
      args: ({ props }) => ({ state: tabOf(props.route.search.tab), limit: 100 })
    }
  }
}).make({
  init: () => ({}),
  update: ($, message) =>
    SubscriptionsPageMessage.match(message, {
      PickedTab: ({ value }) => $.run(patch($.props.route, tabOf(value)))
    }),
  head: () => [Head.title("Subscriptions")],
  view: (h) => {
    const activeTab = tabOf(h.props.route.search.tab)
    const counts = AsyncResult.isSuccess(h.queries.counts) ? h.queries.counts.value : undefined
    const items: ReadonlyArray<TabItem<SubscriptionTab>> = [
      { value: "active", label: labels.active, count: counts?.active ?? 0 },
      { value: "past_due", label: labels.past_due, count: counts?.pastDue ?? 0 },
      { value: "canceling", label: labels.canceling, count: counts?.canceling ?? 0 },
      { value: "ended", label: labels.ended, count: counts?.ended ?? 0 }
    ]
    return h.div.class("page").children(
      AsyncResult.matchWithError(h.queries.subscriptions, {
        onInitial: () => LoadingBlock(h, "Loading subscriptions…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: page }) => {
          const rows: ReadonlyArray<Subscription> = page.data
          return h.div.class("stack").children(
            h.div.class("list-bar").children(
              TabBar(h, {
                label: "Subscription state",
                value: activeTab,
                items,
                onPick: (value) => SubscriptionsPageMessage.PickedTab({ value })
              })
            ),
            Section(h, {
              title: `${labels[activeTab]} subscriptions`,
              flush: true,
              children:
                rows.length === 0
                  ? EmptyState(h, {
                      title:
                        activeTab === "active"
                          ? "No active subscriptions"
                          : `No ${labels[activeTab].toLowerCase()} subscriptions`,
                      hint:
                        activeTab === "active"
                          ? "A subscription appears here once a shopper pays a recurring price."
                          : "Subscriptions that reach this state appear here.",
                      icon: "calendar"
                    })
                  : h.table.class("ds-table", "subscriptions-table").children(
                      h.thead.children(
                        h.tr.children(
                          h.th.children("Subscriber"),
                          h.th.class("num").children("Amount"),
                          h.th.class("cell-renews").children("Renews"),
                          h.th.children("State")
                        )
                      ),
                      h.tbody.children(
                        rows.map((subscription) =>
                          h.tr.key(subscription.id).children(
                            h.td.children(
                              h.div.class("ds-cell-stack").children(
                                h.span.class("ds-cell-title").children(
                                  h.a
                                    .attr(
                                      "href",
                                      AppRoute.print(subscriptionRoute(subscription.id))
                                    )
                                    .children(subscription.subscriberEmail)
                                ),
                                h.span.class("ds-cell-meta").children(
                                  IdChip(h, {
                                    key: subscription.id,
                                    props: {
                                      value: subscription.id,
                                      href: AppRoute.print(subscriptionRoute(subscription.id))
                                    }
                                  })
                                )
                              )
                            ),
                            h.td.class("num").children(formatMoney(subscription.amount)),
                            h.td.class("cell-renews").children(
                              RelativeTime(h, subscription.currentPeriodEnd)
                            ),
                            h.td.children(
                              Badge(
                                h,
                                subscriptionStateOf(subscription),
                                subscriptionTone[subscription.state]
                              )
                            )
                          )
                        )
                      )
                    )
            })
          )
        }
      })
    )
  }
})

export const SubscriptionsPage = SubscriptionsPageNoDeps.pipe(
  Component.provide([GetSubscriptionCounts.layer, ListSubscriptions.layer])
)
