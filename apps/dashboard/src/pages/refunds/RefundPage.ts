import { RefundId } from "@zepay/domain"
import { Component, Head } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { AbsoluteTime, Amount, Badge, Facts, IdChip, PageHead, Section } from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { formatAmount, shortId } from "#domain/money"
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
      h.p.class("crumbs").children(
        h.a.attr("href", AppRoute.print(AppRoute.Refunds())).children("Refunds"),
        h.span.children("/"),
        IdChip(h, { key: "crumb-id", props: { value: h.props.id, href: "" } })
      ),
      AsyncResult.matchWithError(h.queries.refund, {
        onInitial: () => LoadingBlock(h, "Loading the refund…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: refund }) =>
          h.div.class("stack").children(
            PageHead(h, {
              title: "Refund",
              subtitle: refund.reason ?? "No reason recorded",
              actions: [
                Amount(h, {
                  code: refund.amount.currency,
                  value: formatAmount(refund.amount.amount, refund.amount.currency),
                  className: "ds-page-amount"
                }),
                Badge(h, refund.state, refundTone[refund.state])
              ]
            }),
            Section(h, {
              title: "Refund record",
              subtitle: "As the API returned it",
              children: Facts(h, [
                ["Refund", IdChip(h, { key: "refund-id", props: { value: refund.id, href: "" } })],
                [
                  "Payment",
                  IdChip(h, {
                    key: "refund-payment",
                    props: {
                      value: refund.intentId,
                      href: AppRoute.print(AppRoute.Payment({ params: { id: refund.intentId } }))
                    }
                  })
                ],
                ["Reason", refund.reason ?? "none"],
                ["Created", AbsoluteTime(h, refund.createdAt)],
                ["Updated", AbsoluteTime(h, refund.updatedAt)]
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
