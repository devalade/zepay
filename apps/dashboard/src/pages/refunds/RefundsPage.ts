import { RefundState } from "@zepay/domain"
import type { RefundCounts } from "@zepay/api-spec"
import { Command, Component, Head, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import {
  Amount,
  Badge,
  EmptyState,
  IdChip,
  RelativeTime,
  TabBar
} from "@zepay/ui"
import type { TabItem } from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { formatAmount } from "#domain/money"
import { refundTone } from "#domain/tone"
import { GetRefundCounts } from "#queries/refunds"
import { ListEvents } from "#queries/payments"
import { AppRoute, RefundsRoute } from "../../routes.ts"
import type { RefundsRouteValue } from "../../routes.ts"

type TabValue = "" | RefundState

const decodeState = Schema.decodeUnknownOption(RefundState)

const patch = (route: RefundsRouteValue, state: RefundState | undefined) =>
  Router.patchSearch(AppRoute, route, { state }).pipe(Command.asNoop)

const tabOf = (
  counts: RefundCounts | undefined,
  active: TabValue
): ReadonlyArray<TabItem<TabValue>> => {
  const withCount = (value: TabValue, label: string, count: number): TabItem<TabValue> =>
    counts === undefined ? { value, label } : { value, label, count }
  const items: ReadonlyArray<TabItem<TabValue> & { readonly count?: number }> = [
    { value: "", label: "All" },
    withCount("succeeded", "Succeeded", counts?.succeeded ?? 0),
    withCount("pending", "Pending", counts?.pending ?? 0),
    withCount("failed", "Failed", counts?.failed ?? 0)
  ]
  return items.filter(
    (tab) => tab.value === "" || tab.value === active || counts === undefined || (tab.count ?? 0) > 0
  )
}

export const RefundsPageMessage = UiSchema.TaggedEnum({
  PickedTab: { value: Schema.String }
})

export const RefundsPageNoDeps = Html.component({
  name: "RefundsPage",
  props: Schema.Struct({ route: RefundsRoute }),
  model: Schema.Struct({}),
  message: RefundsPageMessage,
  queries: {
    events: { query: ListEvents, args: () => ({ limit: 100 }) },
    counts: { query: GetRefundCounts, args: () => ({}) }
  }
}).make({
  init: () => ({}),
  update: ($, message) =>
    RefundsPageMessage.match(message, {
      PickedTab: ({ value }) =>
        $.run(
          patch($.props.route, Option.getOrUndefined(decodeState(value)))
        )
    }),
  head: () => [Head.title("Refunds")],
  view: (h) => {
    const state = h.props.route.search.state
    const counts = AsyncResult.isSuccess(h.queries.counts) ? h.queries.counts.value : undefined
    return h.div.class("page").children(
      h.section.class("ds-card", "list-card").children(
        h.div.class("list-bar").children(
          TabBar(h, {
            label: "Refund state",
            value: state ?? "",
            items: tabOf(counts, state ?? ""),
            onPick: (value) => RefundsPageMessage.PickedTab({ value }),
            keepInView: true
          })
        ),
        h.div.class("ds-table-scroll").children(
          AsyncResult.matchWithError(h.queries.events, {
            onInitial: () => LoadingBlock(h, "Loading refunds…"),
            onError: (error) => FailureBlock(h, error),
            onDefect: (defect) => DefectBlock(h, defect),
            onSuccess: ({ value: page }) => {
              const refunds = page.data.flatMap((event) =>
                event._tag === "refund_recorded" ? [event.refund] : []
              )
              const rows = state === undefined ? refunds : refunds.filter((refund) => refund.state === state)
              if (rows.length === 0) {
                return EmptyState(h, {
                  title: state === undefined ? "No refunds yet" : "No refunds in this state",
                  hint:
                    state === undefined
                      ? "Refunds appear here once you return part of a captured payment."
                      : "Pick another state to see the other refunds.",
                  icon: "refunds"
                })
              }
              return h.table.class("ds-table").children(
                h.thead.children(
                  h.tr.children(
                    h.th.children("Refund"),
                    h.th.children("Payment"),
                    h.th.children("Created"),
                    h.th.children("Reason"),
                    h.th.class("num").children("Amount"),
                    h.th.children("State")
                  )
                ),
                h.tbody.children(
                  rows.map((refund) =>
                    h.tr.key(refund.id).children(
                      h.td.children(
                        IdChip(h, {
                          key: `${refund.id}-refund`,
                          props: {
                            value: refund.id,
                            href: AppRoute.print(AppRoute.Refund({ params: { id: refund.id } }))
                          }
                        })
                      ),
                      h.td.children(
                        IdChip(h, {
                          key: `${refund.id}-payment`,
                          props: {
                            value: refund.intentId,
                            href: AppRoute.print(AppRoute.Payment({ params: { id: refund.intentId } }))
                          }
                        })
                      ),
                      h.td.children(RelativeTime(h, refund.createdAt)),
                      h.td.children(h.span.class("ds-inline-meta").children(refund.reason ?? "none")),
                      h.td.class("num").children(
                        Amount(h, {
                          code: refund.amount.currency,
                          value: formatAmount(refund.amount.amount, refund.amount.currency)
                        })
                      ),
                      h.td.children(Badge(h, refund.state, refundTone[refund.state]))
                    )
                  )
                )
              )
            }
          })
        )
      )
    )
  }
})

export const RefundsPage = RefundsPageNoDeps.pipe(
  Component.provide([ListEvents.layer, GetRefundCounts.layer])
)
