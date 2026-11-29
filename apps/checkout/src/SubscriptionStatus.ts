import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { SubscriberView } from "@zepay/api-spec"
import type { Subscription } from "@zepay/domain"
import { Button, Icon } from "@zepay/ui"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import { PaymentPageGateway } from "./api/PageGateway.ts"
import { CheckoutFailure } from "./domain/Failure.ts"
import { moneyParts } from "./domain/Money.ts"

const requestKeyOf = (): string =>
  typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : `renewal-${Date.now()}-${Math.round(Math.random() * 1e9)}`

const statusOf = (subscription: Subscription): string => {
  switch (subscription.state) {
    case "active":
      return "Active"
    case "past_due":
      return "Payment due"
    case "canceling":
      return "Canceling"
    case "ended":
      return "Ended"
    case "incomplete":
      return "Starting"
  }
}

const dateText = (value: Subscription["currentPeriodEnd"]): string =>
  new Date(DateTime.toEpochMillis(value)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric"
  })

export const SubscriptionStatusMessage = UiSchema.TaggedEnum({
  Loaded: { view: SubscriberView },
  Failed: { failure: CheckoutFailure },
  ClickedCancel: {},
  Canceled: { view: SubscriberView },
  ClickedPay: {},
  StartedRenewal: { checkoutUrl: Schema.String },
  FailedAction: { failure: CheckoutFailure }
})

type Message = typeof SubscriptionStatusMessage.Type

export class LoadSubscription extends Command.Service<LoadSubscription>()(
  "subscriptionStatus/LoadSubscription",
  { args: { token: Schema.String }, success: SubscriptionStatusMessage }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* PaymentPageGateway
      return ({ token }) =>
        gateway.loadSubscription(token).pipe(
          Effect.match({
            onSuccess: (view) => SubscriptionStatusMessage.Loaded({ view }),
            onFailure: (failure) => SubscriptionStatusMessage.Failed({ failure })
          })
        )
    })
  )
}

export class CancelSubscription extends Command.Service<CancelSubscription>()(
  "subscriptionStatus/CancelSubscription",
  { args: { token: Schema.String }, success: SubscriptionStatusMessage }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* PaymentPageGateway
      return ({ token }) =>
        gateway.cancelSubscription(token).pipe(
          Effect.match({
            onSuccess: (view) => SubscriptionStatusMessage.Canceled({ view }),
            onFailure: (failure) => SubscriptionStatusMessage.FailedAction({ failure })
          })
        )
    })
  )
}

export class StartRenewal extends Command.Service<StartRenewal>()(
  "subscriptionStatus/StartRenewal",
  { args: { token: Schema.String, requestKey: Schema.String }, success: SubscriptionStatusMessage }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* PaymentPageGateway
      return ({ token, requestKey }) =>
        gateway.startRenewal(token, requestKey).pipe(
          Effect.match({
            onSuccess: (checkout) =>
              SubscriptionStatusMessage.StartedRenewal({ checkoutUrl: checkout.checkoutUrl }),
            onFailure: (failure) => SubscriptionStatusMessage.FailedAction({ failure })
          })
        )
    })
  )
}

const SubscriptionStatusDef = Html.component({
  name: "SubscriptionStatus",
  props: Schema.Struct({ token: Schema.String }),
  model: Schema.Struct({
    view: Schema.Option(SubscriberView),
    busy: Schema.Boolean,
    failure: Schema.Option(CheckoutFailure)
  }),
  message: SubscriptionStatusMessage
})

const Notice = (h: Html.H<Message>, text: string) =>
  h.p.class("panel-body").attr("role", "alert").children(text)

export const SubscriptionStatusNoDeps = SubscriptionStatusDef.make({
  init: ($) =>
    $.set({ view: Option.none(), busy: false, failure: Option.none() }).run(
      LoadSubscription.make({ token: $.props.token })
    ),
  update: ($, message) =>
    SubscriptionStatusMessage.match(message, {
      Loaded: ({ view }) =>
        $.set({ ...$.model, view: Option.some(view), busy: false, failure: Option.none() }),
      Failed: ({ failure }) =>
        $.set({ ...$.model, view: Option.none(), busy: false, failure: Option.some(failure) }),
      ClickedCancel: () =>
        $.set({ ...$.model, busy: true, failure: Option.none() }).run(
          CancelSubscription.make({ token: $.props.token })
        ),
      Canceled: ({ view }) =>
        $.set({ ...$.model, view: Option.some(view), busy: false }),
      ClickedPay: () =>
        $.set({ ...$.model, busy: true, failure: Option.none() }).run(
          StartRenewal.make({ token: $.props.token, requestKey: requestKeyOf() })
        ),
      StartedRenewal: ({ checkoutUrl }) => {
        window.location.assign(checkoutUrl)
        return $.set({ ...$.model, busy: false })
      },
      FailedAction: ({ failure }) =>
        $.set({ ...$.model, busy: false, failure: Option.some(failure) })
    }),
  head: () => [Head.title("Your subscription")],
  view: (h, model) =>
    h.main.class("payment-page").children(
      h.div.class("product-sheet").children(
        h.header.class("sheet-head").children(
          h.span.class("brand-mark").children(Icon(h, { name: "routing", size: 16 })),
          h.p.class("brand").children("Zepay"),
          h.p.class("brand-note").children("Subscription")
        ),
        h.section.class("payment-body").children(
          Option.match(model.view, {
            onNone: () =>
              h.div.class("panel").children(
                h.h2.class("panel-title").children("Loading your subscription"),
                h.div.class("ds-skeleton-stack").children(
                  h.span.class("ds-skeleton").style({ width: "52%" }),
                  h.span.class("ds-skeleton").style({ width: "34%" })
                )
              ),
            onSome: (view) => {
              const subscription = view.subscription
              const { prefix, amount } = moneyParts(subscription.amount)
              return h.div.class("stack").children(
                h.div.class("panel").children(
                  h.h1.class("panel-title").children(statusOf(subscription)),
                  h.p.class("amount").children(
                    h.span.class("money-prefix").children(prefix),
                    amount,
                    h.span.class("panel-advice").children(
                      subscription.interval === "year" ? " per year" : " per month"
                    )
                  ),
                  h.p.class("panel-body").children(
                    subscription.state === "past_due"
                      ? `Payment was due on ${dateText(subscription.currentPeriodEnd)}. Pay before the grace period ends to keep the subscription active.`
                      : subscription.state === "canceling"
                        ? `Access continues until ${dateText(subscription.currentPeriodEnd)}. Nothing more will be charged.`
                        : subscription.state === "ended"
                          ? "This subscription has ended."
                          : `Next renewal on ${dateText(subscription.currentPeriodEnd)}.`
                  )
                ),
                view.canPayRenewal
                  ? Button(h, {
                      label: "Pay this renewal",
                      variant: "primary",
                      block: true,
                      loading: model.busy
                    }).on("click", SubscriptionStatusMessage.ClickedPay())
                  : undefined,
                subscription.state === "active" || subscription.state === "past_due"
                  ? Button(h, {
                      label: "Cancel subscription",
                      variant: "secondary",
                      block: true,
                      loading: model.busy
                    }).on("click", SubscriptionStatusMessage.ClickedCancel())
                  : undefined,
                Option.match(model.failure, {
                  onNone: () => undefined,
                  onSome: () => Notice(h, "That did not work. Try again in a moment.")
                }),
                h.p.class("footnote").children(
                  "Canceling stops future renewals and does not refund the current period."
                )
              )
            }
          })
        )
      )
    )
})

const commandLayers = Layer.mergeAll(
  LoadSubscription.layer,
  CancelSubscription.layer,
  StartRenewal.layer
)

export const subscriptionStatusComponent = (gateway: Layer.Layer<PaymentPageGateway>) =>
  SubscriptionStatusNoDeps.pipe(Component.provide(commandLayers.pipe(Layer.provide(gateway))))
