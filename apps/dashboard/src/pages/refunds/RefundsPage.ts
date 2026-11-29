import { refundStates } from "@zepay/domain"
import { Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Badge } from "#components/Badge"
import { DefectBlock, EmptyBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { PageHead, Sheet, StatStrip } from "#components/Sheet"
import { formatCount, formatMoney, formatMoment, shortId } from "#domain/money"
import { refundTone } from "#domain/tone"
import { ListEvents } from "#queries/payments"
import { AppRoute } from "../../routes.ts"

export const RefundsPageMessage = UiSchema.TaggedEnum({
  PickedRefundState: { value: Schema.String }
})

export const RefundsPageNoDeps = Html.component({
  name: "RefundsPage",
  model: Schema.Struct({ state: Schema.String }),
  message: RefundsPageMessage,
  queries: {
    events: { query: ListEvents, args: () => ({ limit: 100 }) }
  }
}).make({
  init: () => ({ state: "" }),
  update: ($, message) => RefundsPageMessage.match(message, { PickedRefundState: ({ value }) => $.evolve({ state: value }) }),
  head: () => [Head.title("Refunds")],
  view: (h, model) =>
    h.div.class("page").children(
      PageHead(h, {
        title: "Refunds",
        hint: "Every refund comes from the payment event feed. Open one for its record."
      }),
      h.div.class("filters").attr("aria-label", "Refund filters").children(
        h.label.class("filter").children(
          h.span.children("State"),
          h.select
            .attr("aria-label", "Refund state filter")
            .value(model.state)
            .on("change", ({ value }) => RefundsPageMessage.PickedRefundState({ value }))
            .children(
              h.option.attr("value", "").children("Any state"),
              refundStates.map((state) => h.option.key(state).attr("value", state).children(state))
            )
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
            StatStrip(h, [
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
            Sheet(h, {
              title: `${formatCount(rows.length)} ${rows.length === 1 ? "refund" : "refunds"}`,
              hint: "Recorded on the feed that feeds the webhooks.",
              children:
                rows.length === 0
                  ? EmptyBlock(h, "No refunds match", "Clear the state filter, or create a refund with the API.")
                  : h.table.class("table table-records").children(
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
                            h.td.class("cell-id").attr("data-label", "Refund").children(
                              h.a
                                .attr("href", AppRoute.print(AppRoute.Refund({ params: { id: refund.id } })))
                                .children(shortId(refund.id))
                            ),
                            h.td.class("cell-id").attr("data-label", "Payment").children(
                              h.a
                                .attr("href", AppRoute.print(AppRoute.Payment({ params: { id: refund.intentId } })))
                                .children(shortId(refund.intentId))
                            ),
                            h.td.attr("data-label", "Created").children(formatMoment(refund.createdAt)),
                            h.td.attr("data-label", "Reason").children(refund.reason ?? "none"),
                            h.td.class("num").attr("data-label", "Amount").children(formatMoney(refund.amount)),
                            h.td.attr("data-label", "State").children(Badge(h, refund.state, refundTone[refund.state]))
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
