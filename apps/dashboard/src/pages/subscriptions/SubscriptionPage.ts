import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { AbsoluteTime, Amount, Badge, Button, Facts, IdChip, RelativeTime, Section } from "@zepay/ui"
import { Subscription, SubscriptionId } from "@zepay/domain"
import type { RenewalAttempt, SubscriptionPeriod } from "@zepay/domain"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { formatAmount, shortId } from "#domain/money"
import { subscriptionTone } from "#domain/tone"
import { SubscriptionsTag } from "#domain/tags"
import { GetSubscription, subscriptionStateOf } from "#queries/subscriptions"
import { Zepay, ZepayFailure } from "#sdk/Zepay"
import { AppRoute } from "../../routes.ts"

const periodLabel = (period: SubscriptionPeriod): string => `Period ${period.index}`

const renewalState = (renewal: RenewalAttempt): string => {
  switch (renewal.state) {
    case "succeeded":
      return "Succeeded"
    case "declined":
      return "Declined"
    case "pending":
      return "Pending"
    case "awaiting_payment":
      return "Awaiting payment"
  }
}

export const SubscriptionPageMessage = UiSchema.TaggedEnum({
  ClickedCancel: {},
  CanceledSubscription: { subscription: Subscription },
  FailedAction: { failure: ZepayFailure }
})

export class CancelSubscription extends Command.Service<CancelSubscription>()(
  "dashboard/CancelSubscription",
  {
    args: { id: SubscriptionId },
    success: SubscriptionPageMessage,
    invalidates: () => [SubscriptionsTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return ({ id }) =>
        zepay.subscriptions.cancel(id).pipe(
          Effect.match({
            onSuccess: (subscription) =>
              SubscriptionPageMessage.CanceledSubscription({ subscription }),
            onFailure: (failure) => SubscriptionPageMessage.FailedAction({ failure })
          })
        )
    })
  )
}

export const SubscriptionPageNoDeps = Html.component({
  name: "SubscriptionPage",
  props: Schema.Struct({ id: SubscriptionId }),
  model: Schema.Struct({
    subscription: Schema.Option(Subscription),
    canceling: Schema.Boolean,
    failure: Schema.Option(ZepayFailure)
  }),
  message: SubscriptionPageMessage,
  queries: {
    subscription: { query: GetSubscription, args: ({ props }) => ({ id: props.id }) }
  }
}).make({
  init: () => ({ subscription: Option.none(), canceling: false, failure: Option.none() }),
  update: ($, message) =>
    SubscriptionPageMessage.match(message, {
      ClickedCancel: () => $.set({ ...$.model, canceling: true, failure: Option.none() }).run(
        CancelSubscription.make({ id: $.props.id })
      ),
      CanceledSubscription: ({ subscription }) =>
        $.set({ ...$.model, subscription: Option.some(subscription), canceling: false }),
      FailedAction: ({ failure }) =>
        $.set({ ...$.model, canceling: false, failure: Option.some(failure) })
    }),
  head: ({ props }) => [Head.title(`Subscription ${shortId(props.id)}`)],
  view: (h, model) =>
    h.div.class("page").children(
      AsyncResult.matchWithError(h.queries.subscription, {
        onInitial: () => LoadingBlock(h, "Loading the subscription…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: detail }) => {
          const live = Option.getOrElse(model.subscription, () => detail.subscription)
          const canCancel = live.state === "active" || live.state === "past_due" || live.state === "incomplete"
          return h.div.class("stack").children(
            Section(h, {
              title: "Subscription",
              subtitle: live.subscriberEmail,
              actions: [
                Amount(h, {
                  code: live.amount.currency,
                  value: formatAmount(live.amount.amount, live.amount.currency),
                  className: "ds-page-amount"
                }),
                Badge(h, subscriptionStateOf(live), subscriptionTone[live.state])
              ],
              children: Facts(h, [
                [
                  "Product",
                  IdChip(h, {
                    key: "subscription-product",
                    props: {
                      value: live.productId,
                      href: AppRoute.print(AppRoute.Product({ params: { id: live.productId } }))
                    }
                  })
                ],
                ["Interval", live.interval === "year" ? "Yearly" : "Monthly"],
                [
                  "Renewal method",
                  live.methodKind === "card"
                    ? "Card on file"
                    : live.methodKind === "mobile_money"
                      ? "Mobile money link"
                      : live.methodKind === "bank_transfer"
                        ? "Bank transfer link"
                        : "Wallet link"
                ],
                ["Next renewal", AbsoluteTime(h, live.currentPeriodEnd)],
                ["Started", AbsoluteTime(h, live.createdAt)],
                [
                  "Grace ends",
                  live.graceEndsAt === undefined ? "—" : AbsoluteTime(h, live.graceEndsAt)
                ]
              ])
            }),
            canCancel
              ? h.div.class("inline-actions").children(
                  Button(h, {
                    label: "Cancel subscription",
                    variant: "secondary",
                    loading: model.canceling
                  }).on("click", SubscriptionPageMessage.ClickedCancel())
                )
              : undefined,
            Option.match(model.failure, {
              onNone: () => undefined,
              onSome: (failure) => FailureBlock(h, failure)
            }),
            Section(h, {
              title: "Billing periods",
              flush: true,
              children: h.table.class("ds-table").children(
                h.thead.children(
                  h.tr.children(
                    h.th.children("Period"),
                    h.th.children("Starts"),
                    h.th.children("Ends"),
                    h.th.children("State")
                  )
                ),
                h.tbody.children(
                  detail.periods.map((period) =>
                    h.tr.key(String(period.index)).children(
                      h.td.children(periodLabel(period)),
                      h.td.children(RelativeTime(h, period.startAt)),
                      h.td.children(RelativeTime(h, period.endAt)),
                      h.td.children(Badge(h, period.state === "paid" ? "Paid" : period.state, period.state === "paid" ? "ok" : "warn"))
                    )
                  )
                )
              )
            }),
            Section(h, {
              title: "Renewal payments",
              flush: true,
              children:
                detail.renewals.length === 0
                  ? h.p.class("ds-empty-line").children("No renewal has been attempted yet.")
                  : h.table.class("ds-table").children(
                      h.thead.children(
                        h.tr.children(
                          h.th.children("Attempt"),
                          h.th.children("State"),
                          h.th.children("Payment"),
                          h.th.children("When")
                        )
                      ),
                      h.tbody.children(
                        detail.renewals.map((renewal) =>
                          h.tr.key(renewal.id).children(
                            h.td.children(`Period ${renewal.periodIndex} · attempt ${renewal.attempt}`),
                            h.td.children(
                              Badge(
                                h,
                                renewalState(renewal),
                                renewal.state === "succeeded"
                                  ? "ok"
                                  : renewal.state === "declined"
                                    ? "danger"
                                    : "warn"
                              )
                            ),
                            h.td.children(
                              renewal.paymentId === undefined
                                ? "—"
                                : IdChip(h, {
                                    key: renewal.id,
                                    props: {
                                      value: renewal.paymentId,
                                      href: AppRoute.print(
                                        AppRoute.Payment({ params: { id: renewal.paymentId } })
                                      )
                                    }
                                  })
                            ),
                            h.td.children(AbsoluteTime(h, renewal.createdAt))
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

export const SubscriptionPage = SubscriptionPageNoDeps.pipe(
  Component.provide([GetSubscription.layer, CancelSubscription.layer])
)
