import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { PublicCheckoutRequest, PublicQuote } from "@zepay/api-spec"
import type { PublicQuotePrice } from "@zepay/api-spec"
import { CurrencyCode, PriceId, ProductId } from "@zepay/domain"
import { Button, Checkbox, Icon, SelectField, TextField, Tooltip } from "@zepay/ui"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import { PaymentPageGateway } from "./api/PageGateway.ts"
import { CheckoutFailure } from "./domain/Failure.ts"
import type { CheckoutFailure as CheckoutFailureType } from "./domain/Failure.ts"
import { failureGuidance } from "./domain/Failure.ts"
import { moneyParts } from "./domain/Money.ts"

const priceLabel = (price: PublicQuotePrice): string => {
  switch (price.type) {
    case "one_time":
      return "One-time"
    case "recurring":
      return price.interval === "year" ? "Yearly" : "Monthly"
  }
}

const moneyText = (price: PublicQuotePrice): string => {
  const { prefix, amount } = moneyParts(price.amount)
  return `${prefix}${amount}`
}

const convertedTooltip = (price: PublicQuotePrice): string | undefined => {
  if (price.source !== "converted") {
    return undefined
  }
  const at =
    price.rateAsOf === undefined
      ? ""
      : ` on ${DateTime.formatIso(price.rateAsOf).slice(0, 16).replace("T", " ")} UTC`
  return price.rate === undefined ? `Converted${at}` : `Converted at ${price.rate}${at}`
}

const requestKeyOf = (): string => {
  const cryptoApi = globalThis.crypto
  return typeof cryptoApi?.randomUUID === "function"
    ? cryptoApi.randomUUID()
    : `page-${Date.now()}-${Math.round(Math.random() * 1e9)}`
}

export const PaymentPageMessage = UiSchema.TaggedEnum({
  LoadedQuote: { quote: PublicQuote },
  FailedLoadQuote: { failure: CheckoutFailure },
  PickedCurrency: { value: Schema.String },
  PickedPrice: { value: Schema.String },
  UpdatedEmail: { value: Schema.String },
  ToggledConsent: { checked: Schema.Boolean },
  SubmittedPayment: {},
  StartedPayment: { checkoutUrl: Schema.String },
  FailedPayment: { failure: CheckoutFailure }
})

export type PaymentPageMessage = typeof PaymentPageMessage.Type

export class LoadQuote extends Command.Service<LoadQuote>()("paymentPage/LoadQuote", {
  args: { productId: ProductId, currency: Schema.OptionFromUndefinedOr(CurrencyCode) },
  success: PaymentPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* PaymentPageGateway
      return ({ productId, currency }) =>
        gateway.loadQuote(productId, Option.getOrUndefined(currency)).pipe(
          Effect.match({
            onSuccess: (quote) => PaymentPageMessage.LoadedQuote({ quote }),
            onFailure: (failure) => PaymentPageMessage.FailedLoadQuote({ failure })
          })
        )
    })
  )
}

export class StartPayment extends Command.Service<StartPayment>()("paymentPage/StartPayment", {
  args: { productId: ProductId, request: PublicCheckoutRequest },
  success: PaymentPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* PaymentPageGateway
      return ({ productId, request }) =>
        gateway.pay(productId, request).pipe(
          Effect.match({
            onSuccess: (checkout) =>
              PaymentPageMessage.StartedPayment({ checkoutUrl: checkout.checkoutUrl }),
            onFailure: (failure) => PaymentPageMessage.FailedPayment({ failure })
          })
        )
    })
  )
}

const ProductHead = (h: Html.H<PaymentPageMessage>, quote: PublicQuote) =>
  h.section.class("product-head").children(
    Option.match(Option.fromUndefinedOr(quote.product.imageUrl), {
      onNone: () => undefined,
      onSome: (src) =>
        h.img.class("product-image").attr("src", src).attr("alt", quote.product.name).attr("loading", "lazy")
    }),
    h.h1.class("product-title").children(quote.product.name),
    Option.match(Option.fromUndefinedOr(quote.product.description), {
      onNone: () => undefined,
      onSome: (description) => h.p.class("product-description").children(description)
    })
  )

const FailureView = (h: Html.H<PaymentPageMessage>, failure: CheckoutFailureType) => {
  const guidance = failureGuidance(failure, "load", undefined)
  return h.section.class("panel panel-error").children(
    h.h2.class("panel-title").children(guidance.title),
    h.p.class("panel-body").attr("role", "alert").children(guidance.body),
    h.p.class("panel-advice").children(guidance.advice)
  )
}

export const PaymentPageNoDeps = Html.component({
  name: "PaymentPage",
  props: Schema.Struct({
    productId: ProductId,
    currency: Schema.OptionFromUndefinedOr(CurrencyCode)
  }),
  model: Schema.Struct({
    quote: Schema.Option(PublicQuote),
    selected: Schema.Option(PriceId),
    currency: Schema.Option(CurrencyCode),
    email: Schema.String,
    emailProblem: Schema.Option(Schema.String),
    consent: Schema.Boolean,
    consentProblem: Schema.Option(Schema.String),
    paying: Schema.Boolean,
    failure: Schema.Option(CheckoutFailure),
    requestKey: Schema.String
  }),
  message: PaymentPageMessage
}).make({
  init: ($) =>
    $.set({
      quote: Option.none(),
      selected: Option.none(),
      currency: $.props.currency,
      email: "",
      emailProblem: Option.none(),
      consent: false,
      consentProblem: Option.none(),
      paying: false,
      failure: Option.none(),
      requestKey: requestKeyOf()
    }).run(LoadQuote.make({ productId: $.props.productId, currency: $.props.currency })),
  update: ($, message) =>
    PaymentPageMessage.match(message, {
      LoadedQuote: ({ quote }) => {
        const current = Option.getOrUndefined($.model.selected)
        const keep = quote.prices.some((price) => price.id === current)
        const selected = keep && current !== undefined ? current : quote.prices[0]?.id
        return $.set({
          ...$.model,
          quote: Option.some(quote),
          currency: Option.some(quote.currency),
          selected: Option.fromUndefinedOr(selected),
          paying: false,
          failure: Option.none()
        })
      },
      FailedLoadQuote: ({ failure }) =>
        $.set({ ...$.model, quote: Option.none(), paying: false, failure: Option.some(failure) }),
      PickedCurrency: ({ value }) => {
        const decoded = Schema.decodeUnknownOption(CurrencyCode)(value)
        return Option.match(decoded, {
          onNone: () => $.model,
          onSome: (currency) =>
            $.set({
              ...$.model,
              currency: Option.some(currency),
              quote: Option.none(),
              paying: false
            }).run(
              LoadQuote.make({ productId: $.props.productId, currency: Option.some(currency) })
            )
        })
      },
      PickedPrice: ({ value }) => {
        const decoded = Schema.decodeUnknownOption(PriceId)(value)
        return Option.match(decoded, {
          onNone: () => $.model,
          onSome: (id) => $.set({ ...$.model, selected: Option.some(id), failure: Option.none() })
        })
      },
      UpdatedEmail: ({ value }) =>
        $.set({ ...$.model, email: value, emailProblem: Option.none() }),
      ToggledConsent: ({ checked }) =>
        $.set({ ...$.model, consent: checked, consentProblem: Option.none() }),
      SubmittedPayment: () => {
        if ($.model.paying) {
          return $.model
        }
        const quote = Option.getOrUndefined($.model.quote)
        const selected = Option.getOrUndefined($.model.selected)
        const currency = Option.getOrUndefined($.model.currency)
        if (quote === undefined || selected === undefined || currency === undefined) {
          return $.model
        }
        const price = quote.prices.find((entry) => entry.id === selected)
        if (price === undefined) {
          return $.model
        }
        const email = $.model.email.trim()
        if (price.type === "recurring" && email === "") {
          return $.set({
            ...$.model,
            emailProblem: Option.some("Add an email so the merchant can send each renewal.")
          })
        }
        if (price.type === "recurring" && !$.model.consent) {
          return $.set({
            ...$.model,
            consentProblem: Option.some("Accept the renewal consent to continue.")
          })
        }
        const request: typeof PublicCheckoutRequest.Type = {
          priceId: selected,
          currency,
          requestKey: $.model.requestKey,
          ...(email === "" ? undefined : { email }),
          ...(price.type === "recurring" ? { consentToSaveCard: true } : undefined)
        }
        return $.set({ ...$.model, paying: true, failure: Option.none() }).run(
          StartPayment.make({ productId: $.props.productId, request })
        )
      },
      StartedPayment: ({ checkoutUrl }) => {
        window.location.assign(checkoutUrl)
        return $.set({ ...$.model, paying: false })
      },
      FailedPayment: ({ failure }) =>
        $.set({ ...$.model, paying: false, failure: Option.some(failure) })
    }),
  head: () => [Head.title("Pay for this product")],
  view: (h, model) => {
    const failure = Option.getOrUndefined(model.failure)
    const view = Option.getOrUndefined(model.quote)
    const selected =
      view === undefined
        ? undefined
        : view.prices.find((price) => price.id === Option.getOrUndefined(model.selected))
    const currency = Option.getOrUndefined(model.currency) ?? view?.currency ?? "USD"
    return h.main.class("payment-page").children(
      h.div.class("product-sheet").children(
        h.header.class("sheet-head").children(
          h.span.class("brand-mark").children(Icon(h, { name: "routing", size: 16 })),
          h.p.class("brand").children("Zepay"),
          h.p.class("brand-note").children("Payment")
        ),
        view === undefined
          ? h.section.class("payment-body").children(
              failure === undefined
                ? h.div.class("panel").children(
                    h.h2.class("panel-title").children("Loading this product"),
                    h.div.class("ds-skeleton-stack").children(
                      h.span.class("ds-skeleton").style({ width: "60%" }),
                      h.span.class("ds-skeleton").style({ width: "38%" })
                    )
                  )
                : FailureView(h, failure)
            )
          : h.section.class("payment-body").children(
              ProductHead(h, view),
              h.div.class("payment-form").children(
                SelectField(h, {
                  key: "currency",
                  props: {
                    name: "payment-currency",
                    label: "Currency",
                    value: currency,
                    placeholder: "Currency",
                    hint: "",
                    invalid: "",
                    compact: true,
                    disabled: false,
                    hideLabel: false,
                    items: view.currencies.map((entry) => ({
                      value: entry.currency,
                      label:
                        entry.source === "converted"
                          ? `${entry.currency} · converted`
                          : entry.currency
                    }))
                  },
                  onEmit: ({ value }) => PaymentPageMessage.PickedCurrency({ value })
                }),
                h.div.class("price-choices").children(
                  view.prices.map((price) =>
                    h.button
                      .key(price.id)
                      .class("price-choice", selected?.id === price.id && "is-selected")
                      .attr("type", "button")
                      .attr("aria-pressed", String(selected?.id === price.id))
                      .on("click", PaymentPageMessage.PickedPrice({ value: price.id }))
                      .children(
                        h.span.class("price-choice-label").children(priceLabel(price)),
                        h.span.class("price-choice-amount").children(moneyText(price))
                      )
                  )
                ),
                selected === undefined
                  ? undefined
                  : h.div.class("price-summary").children(
                      h.p.class("amount").children(...(() => {
                        const { prefix, amount } = moneyParts(selected.amount)
                        return [h.span.class("money-prefix").children(prefix), amount]
                      })()),
                      Option.match(Option.fromUndefinedOr(convertedTooltip(selected)), {
                        onNone: () => undefined,
                        onSome: (tip) =>
                          Tooltip(h, {
                            label: tip,
                            children: h.span.class("converted-hint").children("Converted")
                          })
                      })
                    ),
                selected?.type === "recurring"
                  ? TextField(h, {
                      name: "payment-email",
                      label: "Email",
                      value: model.email,
                      type: "email",
                      inputMode: "email",
                      autoComplete: "email",
                      placeholder: "you@example.com",
                      ...(Option.isSome(model.emailProblem)
                        ? { invalid: model.emailProblem.value }
                        : { hint: "The merchant sends each renewal here." }),
                      onInput: (value) => PaymentPageMessage.UpdatedEmail({ value })
                    })
                  : undefined,
                selected?.type === "recurring"
                  ? Checkbox(h, {
                      key: "consent",
                      props: {
                        name: "save-card-consent",
                        label: `I agree to be charged ${moneyText(selected)} every ${
                          selected.interval === "year" ? "year" : "month"
                        } until I cancel, and to Zepay saving my payment method for these renewals.`,
                        checked: model.consent,
                        disabled: false
                      },
                      onEmit: ({ checked }) =>
                        PaymentPageMessage.ToggledConsent({ checked })
                    })
                  : undefined,
                selected?.type === "recurring"
                  ? Option.match(model.consentProblem, {
                      onNone: () => undefined,
                      onSome: (problem) =>
                        h.p.class("ds-field-error").attr("role", "alert").children(problem)
                    })
                  : undefined,
                failure === undefined ? undefined : FailureView(h, failure),
                Button(h, {
                  label: selected === undefined ? "Pay" : `Pay ${moneyText(selected)}`,
                  variant: "primary",
                  block: true,
                  loading: model.paying,
                  disabled: selected === undefined
                }).on("click", PaymentPageMessage.SubmittedPayment())
              )
            ),
        h.footer.class("sheet-foot").children(
          "You finish this payment on Zepay's secure checkout."
        )
      )
    )
  }
})

const commandLayers = Layer.mergeAll(LoadQuote.layer, StartPayment.layer)

export const paymentPageComponent = (gateway: Layer.Layer<PaymentPageGateway>) =>
  PaymentPageNoDeps.pipe(Component.provide(commandLayers.pipe(Layer.provide(gateway))))
