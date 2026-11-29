import { refundStates } from "@zepay/domain"
import { Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Badge } from "#components/Badge"
import { DefectBlock, EmptyBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { PageHead, Sheet } from "#components/Sheet"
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
        hint: "Refunds come from the event feed, the only refund read the v1 SDK pages. Open one for its record."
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
          return Sheet(h, {
            title: `${formatCount(rows.length)} ${rows.length === 1 ? "refund" : "refunds"}`,
            hint: "Recorded on the feed that feeds the webhooks.",
            children:
              rows.length === 0
                ? EmptyBlock(h, "No refunds match", "Clear the state filter, or create a refund with the API.")
                : h.table.class("table").children(
                    h.thead.children(
                      h.tr.children(
                        h.th.children("Refund"),
                        h.th.class("col-payment").children("Payment"),
                        h.th.class("col-created").children("Created"),
                        h.th.children("Reason"),
                        h.th.class("num").children("Amount"),
                        h.th.children("State")
                      )
                    ),
                    h.tbody.children(
                      rows.map((refund) =>
                        h.tr.key(refund.id).children(
                          h.td.class("cell-id").children(
                            h.a
                              .attr("href", AppRoute.print(AppRoute.Refund({ params: { id: refund.id } })))
                              .children(shortId(refund.id))
                          ),
                          h.td.class("cell-id col-payment").children(
                            h.a
                              .attr("href", AppRoute.print(AppRoute.Payment({ params: { id: refund.intentId } })))
                              .children(shortId(refund.intentId))
                          ),
                          h.td.class("col-created").children(formatMoment(refund.createdAt)),
                          h.td.children(refund.reason ?? "none"),
                          h.td.class("num").children(formatMoney(refund.amount)),
                          h.td.children(Badge(h, refund.state, refundTone[refund.state]))
                        )
                      )
                    )
                  )
          })
        }
      })
    )
})

export const RefundsPage = RefundsPageNoDeps.pipe(Component.provide([ListEvents.layer]))
