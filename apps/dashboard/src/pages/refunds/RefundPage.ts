import { RefundId } from "@zepay/domain"
import { Component, Head } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Badge } from "#components/Badge"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { KeyValue, PageHead, Sheet } from "#components/Sheet"
import { formatMoney, formatMoment, shortId } from "#domain/money"
import { refundTone } from "#domain/tone"
import { GetRefund } from "#queries/refunds"
import { AppRoute } from "../../routes.ts"

export const RefundPageNoDeps = Html.component({
  name: "RefundPage",
  props: Schema.Struct({ id: RefundId }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    refund: { query: GetRefund, args: ({ props }) => ({ id: props.id }) }
  }
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: ({ props }) => [Head.title(`Refund ${shortId(props.id)}`)],
  view: (h) =>
    h.div.class("page").children(
      h.p.class("crumbs").children(h.a.attr("href", AppRoute.print(AppRoute.Refunds())).children("Refunds")),
      AsyncResult.matchWithError(h.queries.refund, {
        onInitial: () => LoadingBlock(h, "Loading the refund…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: refund }) =>
          h.div.class("stack").children(
            PageHead(h, {
              title: `Refund ${shortId(refund.id)}`,
              hint: refund.reason ?? "No reason recorded"
            }),
            h.div.class("metrics").children(
              h.div.class("metric").children(
                h.p.class("metric-label").children("Amount"),
                h.p.class("metric-value").children(formatMoney(refund.amount))
              ),
              h.div.class("metric").children(
                h.p.class("metric-label").children("State"),
                h.p.class("metric-value").children(Badge(h, refund.state, refundTone[refund.state]))
              )
            ),
            Sheet(h, {
              title: "Refund record",
              hint: "As the API returned it.",
              children: KeyValue(h, [
                ["Refund id", refund.id],
                ["Payment", shortId(refund.intentId)],
                ["Reason", refund.reason ?? "none"],
                ["Created", formatMoment(refund.createdAt)],
                ["Updated", formatMoment(refund.updatedAt)]
              ])
            }),
            h.p.class("footnote").children(
              h.a
                .attr("href", AppRoute.print(AppRoute.Payment({ params: { id: refund.intentId } })))
                .children("Open the payment")
            )
          )
      })
    )
})

export const RefundPage = RefundPageNoDeps.pipe(Component.provide([GetRefund.layer]))
