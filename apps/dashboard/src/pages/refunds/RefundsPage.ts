import { refundStates } from "@zepay/domain"
import { Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import {
  Amount,
  Badge,
  EmptyState,
  IdChip,
  Metrics,
  PageHead,
  RelativeTime,
  Section,
  SelectField
} from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { formatAmount, formatCount } from "#domain/money"
import { refundTone } from "#domain/tone"
import { ListEvents } from "#queries/payments"
import { AppRoute } from "../../routes.ts"

export const RefundsPageMessage = UiSchema.TaggedEnum({
  PickedRefundState: { value: Schema.String }
})

const stateItems = [
  { value: "", label: "Any state" },
  ...refundStates.map((state) => ({ value: state, label: state }))
]

export const RefundsPageNoDeps = Html.component({
  name: "RefundsPage",
  model: Schema.Struct({ state: Schema.String }),
  message: RefundsPageMessage,
  queries: {
    events: { query: ListEvents, args: () => ({ limit: 100 }) }
  }
}).make({
  init: () => ({ state: "" }),
  update: ($, message) =>
    RefundsPageMessage.match(message, { PickedRefundState: ({ value }) => $.evolve({ state: value }) }),
  head: () => [Head.title("Refunds")],
  view: (h, model) =>
    h.div.class("page").children(
      PageHead(h, {
        title: "Refunds",
        subtitle: "Every refund comes from the payment event feed."
      }),
      h.div.class("ds-toolbar").attr("aria-label", "Refund filters").children(
        SelectField(h, {
          key: "refund-state",
          props: {
            name: "refund-state",
            label: "State",
            value: model.state,
            placeholder: "Any state",
            hint: "",
            invalid: "",
            compact: true,
            disabled: false,
            hideLabel: true,
            items: stateItems
          },
          onEmit: ({ value }) => RefundsPageMessage.PickedRefundState({ value })
        }),
        model.state === ""
          ? undefined
          : h.a.class("ds-btn ds-btn-sm ds-btn-ghost").attr("href", AppRoute.print(AppRoute.Refunds())).children(
              "Reset"
            )
      ),
      AsyncResult.matchWithError(h.queries.events, {
        onInitial: () => LoadingBlock(h, "Loading refunds…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: page }) => {
          const refunds = page.data.flatMap((event) => (event._tag === "refund_recorded" ? [event.refund] : []))
          const rows = model.state === "" ? refunds : refunds.filter((refund) => refund.state === model.state)
          return h.div.class("stack").children(
            Metrics(h, [
              { label: "Refunds", value: formatCount(rows.length) },
              {
                label: "Succeeded",
                value: formatCount(rows.filter((refund) => refund.state === "succeeded").length)
              },
              {
                label: "Pending",
                value: formatCount(rows.filter((refund) => refund.state === "pending").length)
              }
            ]),
            Section(h, {
              title: `${formatCount(rows.length)} ${rows.length === 1 ? "refund" : "refunds"}`,
              subtitle: "Recorded on the feed that feeds the webhooks",
              flush: true,
              children:
                rows.length === 0
                  ? EmptyState(h, {
                      title: "No refunds match",
                      hint: "Clear the state filter, or create a refund with the API.",
                      icon: "refunds"
                    })
                  : h.table.class("ds-table").children(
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
            })
          )
        }
      })
    )
})

export const RefundsPage = RefundsPageNoDeps.pipe(Component.provide([ListEvents.layer]))
