import { Command, Component, Head, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { CheckoutSummary, PublicCheckoutRequest, PublicQuote } from "@zepay/api-spec"
import type { PublicQuotePrice } from "@zepay/api-spec"
import {
  CheckoutSessionId,
  CurrencyCode,
  MobileMoneyProvider,
  PaymentIntent,
  PaymentMethod,
  PriceId,
  ProductId,
  TokenId,
  mobileMoneyProviderFor
} from "@zepay/domain"
import { Checkbox, CurrencyItem, Icon, SelectField, TextField } from "@zepay/ui"
import { Effect, Layer, Option, Redacted, Schema, Stream } from "effect"
import { PaymentPageGateway } from "./api/PageGateway.ts"
import { cardPayload, cardValidation, emptyCard, phoneProblem } from "./domain/Card.ts"
import type { CardPayload, CardStateValue, Today } from "./domain/Card.ts"
import { CheckoutFailure } from "./domain/Failure.ts"
import type { CheckoutFailure as CheckoutFailureType } from "./domain/Failure.ts"
import { failureGuidance, unchargedAdvice } from "./domain/Failure.ts"
import { endedUncharged, phaseOf, phases, pollInterval, pollLimit } from "./domain/Intent.ts"
import { moneyText } from "./domain/Money.ts"
import { MethodKind } from "./Messages.ts"
import { ActionPanel, ClosedPanel, FailurePanel, LoadingPanel, SettledPanel } from "./views/Panels.ts"
import { PaymentStep, offeredMethods } from "./views/Payment.ts"
import { CheckoutShell } from "./views/Shell.ts"
import type { OrderView } from "./views/Shell.ts"

const priceLabel = (price: PublicQuotePrice): string => {
  switch (price.type) {
    case "one_time":
      return "One-time"
    case "recurring":
      return price.interval === "year" ? "Yearly" : "Monthly"
  }
}

const intervalOf = (price: PublicQuotePrice): "month" | "year" | undefined => {
  switch (price.type) {
    case "one_time":
      return undefined
    case "recurring":
      return price.interval === "year" ? "year" : "month"
  }
}

const PriceChoice = (
  h: Html.H<PaymentPageMessage>,
  price: PublicQuotePrice,
  selected: boolean
) =>
  h.button
    .key(price.id)
    .class("price-choice", selected && "is-selected")
    .attr("type", "button")
    .attr("aria-pressed", String(selected))
    .on("click", PaymentPageMessage.PickedPrice({ value: price.id }))
    .children(
      h.span.class("price-choice-label").children(priceLabel(price)),
      h.span.class("price-choice-amount").children(moneyText(price.amount))
    )

const requestKeyOf = (): string => {
  const cryptoApi = globalThis.crypto
  return typeof cryptoApi?.randomUUID === "function"
    ? cryptoApi.randomUUID()
    : `page-${Date.now()}-${Math.round(Math.random() * 1e9)}`
}

const emailPattern = /^\s*[^\s@]+@[^\s@]+\.[^\s@]{2,}\s*$/u

const requestOf = (
  model: PaymentPageModel,
  price: PublicQuotePrice,
  currency: CurrencyCode
): typeof PublicCheckoutRequest.Type => {
  const email = model.email.trim()
  return {
    priceId: price.id,
    currency,
    requestKey: model.tries === 0 ? model.requestKey : `${model.requestKey}:${model.tries}`,
    ...(email === "" ? undefined : { email }),
    ...(price.type === "recurring" ? { consentToSaveCard: true } : undefined)
  }
}

export const PaymentPageMessage = UiSchema.TaggedEnum({
  LoadedQuote: { quote: PublicQuote },
  FailedLoadQuote: { failure: CheckoutFailure },
  PickedCurrency: { value: Schema.String },
  PickedPrice: { value: Schema.String },
  ToggledSummary: {},
  PickedPicture: { index: Schema.Int },
  PressedPicture: { x: Schema.Int },
  ReleasedPicture: { x: Schema.Int },
  UpdatedEmail: { value: Schema.String },
  ToggledConsent: { checked: Schema.Boolean },
  PickedMethod: { method: MethodKind },
  UpdatedCardNumber: { value: Schema.Redacted(Schema.String) },
  UpdatedCardExpiry: { value: Schema.String },
  UpdatedCardSecurityCode: { value: Schema.Redacted(Schema.String) },
  UpdatedCardHolder: { value: Schema.String },
  UpdatedMobileProvider: { provider: MobileMoneyProvider },
  UpdatedMobileNumber: { value: Schema.String },
  SubmittedPayment: {},
  StartedSession: { session: CheckoutSessionId, email: Schema.String },
  FailedSession: { failure: CheckoutFailure },
  LoadedSession: { payment: PaymentIntent, summary: CheckoutSummary },
  FailedLoadSession: { failure: CheckoutFailure },
  TokenizedCard: { token: TokenId },
  FailedTokenizeCard: { failure: CheckoutFailure },
  ConfirmedPayment: { payment: PaymentIntent },
  FailedConfirmPayment: { failure: CheckoutFailure, payment: Schema.Option(PaymentIntent) },
  ClickedTryAgain: {},
  TickedPoll: {},
  ClickedCheckStatus: {},
  RefreshedPayment: { payment: PaymentIntent },
  FailedRefreshPayment: { failure: CheckoutFailure }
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

export class OpenSession extends Command.Service<OpenSession>()("paymentPage/OpenSession", {
  args: { productId: ProductId, request: PublicCheckoutRequest },
  success: PaymentPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* PaymentPageGateway
      return ({ productId, request }) =>
        gateway.openSession(productId, request).pipe(
          Effect.match({
            onSuccess: (checkout) =>
              PaymentPageMessage.StartedSession({
                session: checkout.sessionId,
                email: request.email ?? ""
              }),
            onFailure: (failure) => PaymentPageMessage.FailedSession({ failure })
          })
        )
    })
  )
}

export class LoadSession extends Command.Service<LoadSession>()("paymentPage/LoadSession", {
  args: { id: CheckoutSessionId },
  success: PaymentPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* PaymentPageGateway
      return ({ id }) =>
        gateway.loadSession(id).pipe(
          Effect.match({
            onSuccess: (view) =>
              PaymentPageMessage.LoadedSession({
                payment: view.payment,
                summary: view.summary
              }),
            onFailure: (failure) => PaymentPageMessage.FailedLoadSession({ failure })
          })
        )
    })
  )
}

export class TokenizeCard extends Command.Service<TokenizeCard>()("paymentPage/TokenizeCard", {
  args: {
    session: CheckoutSessionId,
    number: Schema.Redacted(Schema.String),
    expMonth: Schema.Int,
    expYear: Schema.Int,
    cvc: Schema.Redacted(Schema.String),
    holder: Schema.String
  },
  success: PaymentPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* PaymentPageGateway
      return (values) => {
        const card: CardPayload = {
          number: Redacted.value(values.number),
          expMonth: values.expMonth,
          expYear: values.expYear,
          cvc: Redacted.value(values.cvc),
          holderName: values.holder.trim()
        }
        return gateway.tokenizeCard(values.session, card).pipe(
          Effect.match({
            onSuccess: (token) => PaymentPageMessage.TokenizedCard({ token }),
            onFailure: (failure) => PaymentPageMessage.FailedTokenizeCard({ failure })
          })
        )
      }
    })
  )
}

export class ConfirmPayment extends Command.Service<ConfirmPayment>()("paymentPage/ConfirmPayment", {
  args: { id: CheckoutSessionId, method: PaymentMethod },
  success: PaymentPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* PaymentPageGateway
      return ({ id, method }) =>
        gateway.confirmPayment(id, method).pipe(
          Effect.matchEffect({
            onSuccess: (payment) => Effect.succeed(PaymentPageMessage.ConfirmedPayment({ payment })),
            // Only the payment itself says whether another try is safe.
            onFailure: (failure) =>
              gateway.loadSession(id).pipe(
                Effect.option,
                Effect.map((view) =>
                  PaymentPageMessage.FailedConfirmPayment({
                    failure,
                    payment: Option.map(view, ({ payment }) => payment)
                  })
                )
              )
          })
        )
    })
  )
}

export class RefreshPayment extends Command.Service<RefreshPayment>()("paymentPage/RefreshPayment", {
  args: { id: CheckoutSessionId },
  success: PaymentPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* PaymentPageGateway
      return ({ id }) =>
        gateway.loadSession(id).pipe(
          Effect.match({
            onSuccess: (view) =>
              PaymentPageMessage.RefreshedPayment({ payment: view.payment }),
            onFailure: (failure) => PaymentPageMessage.FailedRefreshPayment({ failure })
          })
        )
    })
  )
}

const orderOf = (quote: PublicQuote, price: PublicQuotePrice | undefined): OrderView => {
  const description = quote.product.description
  const images = quote.product.images
  if (price === undefined) {
    return {
      sellerName: quote.sellerName,
      productName: quote.product.name,
      ...(description === undefined ? undefined : { description }),
      images,
      total: "",
      lines: []
    }
  }
  const interval = intervalOf(price)
  return {
    sellerName: quote.sellerName,
    productName: quote.product.name,
    ...(description === undefined ? undefined : { description }),
    images,
    total: moneyText(price.amount),
    ...(interval === undefined ? undefined : { interval }),
    lines: [],
    ...(price.from === undefined
      ? undefined
      : { convertedFrom: `Converted from ${price.from.currency}` })
  }
}

// The success screen needs the server's summary for the next renewal and the
// subscriber link; until it answers, the quote is enough to name and price it.
const summaryOf = (
  quote: PublicQuote,
  price: PublicQuotePrice,
  email: string,
  consent: boolean
): CheckoutSummary => {
  const interval = intervalOf(price)
  return {
    sellerName: quote.sellerName,
    productName: quote.product.name,
    ...(quote.product.imageUrl === undefined ? undefined : { imageUrl: quote.product.imageUrl }),
    ...(quote.product.description === undefined
      ? undefined
      : { description: quote.product.description }),
    ...(quote.product.images.length === 0 ? undefined : { images: quote.product.images }),
    ...(interval === undefined ? undefined : { interval }),
    ...(email.trim() === "" ? undefined : { receiptEmail: email.trim() }),
    consentedToRecurring: consent,
    ...(price.from === undefined ? undefined : { convertedFrom: price.from }),
    ...(price.rate === undefined ? undefined : { convertedRate: price.rate })
  }
}

export interface PaymentPageModel {
  readonly quote: Option.Option<PublicQuote>
  readonly selected: Option.Option<PriceId>
  readonly currency: Option.Option<CurrencyCode>
  readonly detailsOpen: boolean
  readonly picture: number
  readonly pictureFrom: Option.Option<number>
  readonly email: string
  readonly emailProblem: Option.Option<string>
  readonly consent: boolean
  readonly consentProblem: Option.Option<string>
  readonly session: Option.Option<CheckoutSessionId>
  /** The email the open session was made with, so a changed one starts again. */
  readonly sessionEmail: string
  readonly payment: Option.Option<PaymentIntent>
  readonly summary: Option.Option<CheckoutSummary>
  readonly phase: (typeof phases)[number]
  readonly method: MethodKind
  readonly card: CardStateValue
  readonly provider: MobileMoneyProvider
  readonly phone: string
  readonly phoneProblem: Option.Option<string>
  readonly paying: boolean
  readonly polling: boolean
  readonly attempts: number
  readonly failure: Option.Option<CheckoutFailureType>
  readonly requestKey: string
  readonly tries: number
  readonly uncharged: boolean
  readonly today: Today
}

const swipeDistance = 40

const swiped = (model: PaymentPageModel, x: number): PaymentPageModel => {
  const from = Option.getOrUndefined(model.pictureFrom)
  if (from === undefined || Math.abs(x - from) < swipeDistance) {
    return { ...model, pictureFrom: Option.none() }
  }
  const next = x < from ? model.picture + 1 : model.picture - 1
  return { ...model, picture: Math.max(next, 0), pictureFrom: Option.none() }
}

const selectedPriceOf = (
  quote: PublicQuote,
  selected: Option.Option<PriceId>
): PublicQuotePrice | undefined =>
  quote.prices.find((price) => price.id === Option.getOrUndefined(selected))

const sessionReady = (model: PaymentPageModel): CheckoutSessionId | undefined => {
  const session = Option.getOrUndefined(model.session)
  return session !== undefined && model.sessionEmail === model.email.trim() ? session : undefined
}

const offeredOf = (quote: PublicQuote | undefined): ReadonlyArray<MethodKind> =>
  quote === undefined ? [] : offeredMethods(quote.methods, quote.currency)

const methodOf = (model: PaymentPageModel): MethodKind => {
  const offered = offeredOf(Option.getOrUndefined(model.quote))
  return offered.includes(model.method) ? model.method : offered[0] ?? model.method
}

const expiryOf = (value: string): string => {
  const digits = value.replaceAll(/\D/g, "").slice(0, 4)
  return digits.length <= 2 ? digits : `${digits.slice(0, 2)}/${digits.slice(2)}`
}

const withPayment = (
  model: PaymentPageModel,
  payment: PaymentIntent,
  poll: boolean
): PaymentPageModel => {
  const phase = phaseOf(payment)
  return {
    ...model,
    phase,
    payment: Option.some(payment),
    // The outcome is what the shopper needs next, not the product detail.
    detailsOpen: phase === "collect" ? model.detailsOpen : false,
    paying: false,
    polling: poll && phase === "awaiting",
    failure: Option.none()
  }
}

/** The last payment ended uncharged: the next press of Pay starts another one. */
const startOver = (model: PaymentPageModel): PaymentPageModel => ({
  ...model,
  tries: model.tries + 1,
  session: Option.none(),
  sessionEmail: "",
  payment: Option.none(),
  summary: Option.none(),
  phase: "collect" as const,
  paying: false,
  polling: false,
  attempts: 0,
  failure: Option.none()
})

const unpayablePanel = (h: Html.H<PaymentPageMessage>) =>
  h.section.class("panel").children(
    h.h2.class("panel-title").children("This seller cannot take payments yet."),
    h.p.class("panel-body").children("Contact the seller.")
  )

const formPanel = (
  h: Html.H<PaymentPageMessage>,
  model: PaymentPageModel,
  quote: PublicQuote,
  price: PublicQuotePrice
) => {
  const failure = Option.getOrUndefined(model.failure)
  const interval = intervalOf(price)
  const consent =
    interval === undefined
      ? undefined
      : h.div.class("stack").children(
          Checkbox(h, {
            key: "consent",
            props: {
              name: "save-card-consent",
              label: `I agree to be charged ${moneyText(price.amount)} every ${interval} until I cancel, and to Zepay saving my payment method for these renewals.`,
              checked: model.consent,
              disabled: false
            },
            onEmit: ({ checked }) => PaymentPageMessage.ToggledConsent({ checked })
          }),
          Option.match(model.consentProblem, {
            onNone: () => undefined,
            onSome: (problem) =>
              h.p.class("ds-field-error").attr("role", "alert").children(problem)
          })
        )
  return h.section.class("panel").children(
    h.div.class("stack").children(
      TextField(h, {
        name: "payment-email",
        label: "Email",
        value: model.email,
        type: "email",
        inputMode: "email",
        autoComplete: "email",
        placeholder: "you@example.com",
        ...(Option.isSome(model.emailProblem)
          ? { invalid: model.emailProblem.value }
          : {
              hint:
                interval === undefined
                  ? "Your receipt goes here."
                  : "The merchant sends each renewal here."
            }),
        onInput: (value) => PaymentPageMessage.UpdatedEmail({ value })
      }),
      failure === undefined
        ? undefined
        : FailurePanel(h, {
            guidance: {
              ...failureGuidance(failure, "confirm", price.amount.currency),
              ...(model.uncharged ? { advice: unchargedAdvice } : undefined)
            },
            failure
          }),
      PaymentStep(h, {
        state: {
          method: model.method,
          card: model.card,
          today: model.today,
          provider: model.provider,
          phone: model.phone,
          phoneProblem: model.phoneProblem,
          presetMethod: Option.none()
        },
        handlers: {
          pickedMethod: (method) => PaymentPageMessage.PickedMethod({ method }),
          updatedCardNumber: (value) => PaymentPageMessage.UpdatedCardNumber({ value }),
          updatedCardExpiry: (value) => PaymentPageMessage.UpdatedCardExpiry({ value }),
          updatedCardSecurityCode: (value) =>
            PaymentPageMessage.UpdatedCardSecurityCode({ value }),
          updatedCardHolder: (value) => PaymentPageMessage.UpdatedCardHolder({ value }),
          updatedMobileProvider: (provider) =>
            PaymentPageMessage.UpdatedMobileProvider({ provider }),
          updatedMobileNumber: (value) => PaymentPageMessage.UpdatedMobileNumber({ value }),
          submittedCard: () => PaymentPageMessage.SubmittedPayment(),
          submittedMobile: () => PaymentPageMessage.SubmittedPayment(),
          submittedBank: () => PaymentPageMessage.SubmittedPayment(),
          submittedPreset: () => PaymentPageMessage.SubmittedPayment()
        },
        amount: price.amount,
        methods: quote.methods,
        interval,
        loading: false,
        disabled: false,
        beforeButton: consent
      })
    )
  )
}

const panelOf = (
  h: Html.H<PaymentPageMessage>,
  model: PaymentPageModel,
  quote: PublicQuote,
  price: PublicQuotePrice | undefined
) => {
  const payment = Option.getOrUndefined(model.payment)
  const failure = Option.getOrUndefined(model.failure)
  switch (model.phase) {
    case "loading":
      return LoadingPanel(h)
    case "load_failed":
      return failure === undefined
        ? LoadingPanel(h)
        : FailurePanel(h, {
            guidance: failureGuidance(failure, "load", undefined),
            failure
          })
    case "declined": {
      if (failure === undefined || price === undefined) {
        return LoadingPanel(h)
      }
      return FailurePanel(h, {
        guidance: failureGuidance(failure, "confirm", price.amount.currency),
        failure
      })
    }
    case "collect":
      if (price === undefined) {
        return LoadingPanel(h)
      }
      return offeredOf(quote).length === 0 ? unpayablePanel(h) : formPanel(h, model, quote, price)
    case "submitting":
      return h.section.class("panel").children(
        h.h2.class("panel-title").children("Contacting your bank"),
        h.p.attr("role", "status").class("panel-body").children(
          "Keep this page open while the payment is sent. It usually takes a few seconds."
        )
      )
    case "awaiting":
      return payment === undefined
        ? LoadingPanel(h)
        : ActionPanel(h, {
            payment,
            polling: model.polling,
            attempts: model.attempts,
            failure,
            onCheckStatus: () => PaymentPageMessage.ClickedCheckStatus()
          })
    case "paid":
      return payment === undefined
        ? LoadingPanel(h)
        : SettledPanel(h, {
            payment,
            summary:
              Option.getOrElse(model.summary, () =>
                summaryOf(
                  quote,
                  price === undefined ? quote.prices[0] : price,
                  model.email,
                  model.consent
                )
              )
          })
    case "closed":
      return payment === undefined
        ? LoadingPanel(h)
        : ClosedPanel(
            h,
            payment,
            endedUncharged(payment) ? () => PaymentPageMessage.ClickedTryAgain() : undefined
          )
    default: {
      const unreachable: never = model.phase
      return unreachable
    }
  }
}

export const PaymentPageNoDeps = Html.component({
  name: "PaymentPage",
  props: Schema.Struct({
    productId: ProductId,
    currency: Schema.OptionFromUndefinedOr(CurrencyCode),
    today: Schema.Struct({ year: Schema.Int, month: Schema.Int })
  }),
  model: Schema.Struct({
    quote: Schema.Option(PublicQuote),
    selected: Schema.Option(PriceId),
    currency: Schema.Option(CurrencyCode),
    detailsOpen: Schema.Boolean,
    picture: Schema.Int,
    pictureFrom: Schema.Option(Schema.Int),
    email: Schema.String,
    emailProblem: Schema.Option(Schema.String),
    consent: Schema.Boolean,
    consentProblem: Schema.Option(Schema.String),
    session: Schema.Option(CheckoutSessionId),
    sessionEmail: Schema.String,
    payment: Schema.Option(PaymentIntent),
    summary: Schema.Option(CheckoutSummary),
    phase: Schema.Literals(phases),
    method: MethodKind,
    card: cardValidation({ year: 2000, month: 1 }).State,
    provider: MobileMoneyProvider,
    phone: Schema.String,
    phoneProblem: Schema.Option(Schema.String),
    paying: Schema.Boolean,
    polling: Schema.Boolean,
    attempts: Schema.Int,
    failure: Schema.Option(CheckoutFailure),
    requestKey: Schema.String,
    tries: Schema.Int,
    uncharged: Schema.Boolean,
    today: Schema.Struct({ year: Schema.Int, month: Schema.Int })
  }),
  message: PaymentPageMessage
}).make({
  init: ($) =>
    $.set({
      quote: Option.none(),
      selected: Option.none(),
      currency: $.props.currency,
      detailsOpen: false,
      picture: 0,
      pictureFrom: Option.none(),
      email: "",
      emailProblem: Option.none(),
      consent: false,
      consentProblem: Option.none(),
      session: Option.none(),
      sessionEmail: "",
      payment: Option.none(),
      summary: Option.none(),
      phase: "loading" as const,
      method: "card" as const,
      card: emptyCard(),
      provider: "mtn" as const,
      phone: "",
      phoneProblem: Option.none(),
      paying: false,
      polling: false,
      attempts: 0,
      failure: Option.none(),
      requestKey: requestKeyOf(),
      tries: 0,
      uncharged: false,
      today: $.props.today
    }).run(LoadQuote.make({ productId: $.props.productId, currency: $.props.currency })),
  update: ($, message) => {
    const advance = (model: PaymentPageModel, session: CheckoutSessionId) => {
      const currency = Option.getOrUndefined(model.currency) ??
        Option.getOrUndefined(model.payment)?.amount.currency
      const method = methodOf(model)
      if (method === "card") {
        const values = cardValidation(model.today).validate(model.card).value
        return Option.match(values, {
          onNone: () => $.set({ ...model, phase: "collect" as const, paying: false }),
          onSome: (fields) =>
            Option.match(cardPayload(fields), {
              onNone: () => $.set({ ...model, phase: "collect" as const, paying: false }),
              onSome: (card) =>
                $.set({ ...model, phase: "submitting" as const, paying: true }).run(
                  TokenizeCard.make({
                    session,
                    number: fields.number,
                    expMonth: card.expMonth,
                    expYear: card.expYear,
                    cvc: fields.cvc,
                    holder: fields.holder
                  })
                )
            })
        })
      }
      if (method === "mobile_money") {
        const problem = phoneProblem(model.phone)
        if (Option.isSome(problem)) {
          return $.set({
            ...model,
            phoneProblem: problem,
            phase: "collect" as const,
            paying: false
          })
        }
        return $.set({ ...model, phase: "submitting" as const, paying: true }).run(
          ConfirmPayment.make({
            id: session,
            method: {
              _tag: "mobile_money",
              provider: currency === undefined
                ? model.provider
                : mobileMoneyProviderFor(currency, model.provider),
              phoneNumber: model.phone.trim()
            }
          })
        )
      }
      return $.set({ ...model, phase: "submitting" as const, paying: true }).run(
        ConfirmPayment.make({ id: session, method: { _tag: "bank_transfer" } })
      )
    }

    const open = (model: PaymentPageModel, price: PublicQuotePrice, quote: PublicQuote) =>
      $.set({ ...model, phase: "submitting" as const, paying: true }).run(
        OpenSession.make({
          productId: $.props.productId,
          request: requestOf(model, price, quote.currency)
        })
      )

    return PaymentPageMessage.match(message, {
      LoadedQuote: ({ quote }) => {
        const current = Option.getOrUndefined($.model.selected)
        const keep = quote.prices.some((price) => price.id === current)
        const selected = keep && current !== undefined ? current : quote.prices[0]?.id
        const model: PaymentPageModel = {
          ...$.model,
          quote: Option.some(quote),
          currency: Option.some(quote.currency),
          selected: Option.fromUndefinedOr(selected),
          // A shopper choosing between prices needs the list before paying,
          // so the phone opens the summary instead of hiding the choice.
          detailsOpen: $.model.detailsOpen || quote.prices.length > 1,
          session: Option.none(),
          sessionEmail: "",
          payment: Option.none(),
          summary: Option.none(),
          phase: "collect" as const,
          paying: false,
          failure: Option.none()
        }
        return $.set(model)
      },
      FailedLoadQuote: ({ failure }) =>
        $.set({
          ...$.model,
          quote: Option.none(),
          phase: "load_failed" as const,
          failure: Option.some(failure)
        }),
      PickedCurrency: ({ value }) => {
        if ($.model.paying) {
          return $.model
        }
        const decoded = Schema.decodeUnknownOption(CurrencyCode)(value)
        return Option.match(decoded, {
          onNone: () => $.model,
          onSome: (currency) =>
            $.set({
              ...$.model,
              currency: Option.some(currency),
              quote: Option.none(),
              session: Option.none(),
              sessionEmail: "",
              payment: Option.none(),
              summary: Option.none(),
              phase: "loading" as const,
              paying: false
            }).run(
              LoadQuote.make({ productId: $.props.productId, currency: Option.some(currency) })
            )
        })
      },
      PickedPrice: ({ value }) => {
        if ($.model.paying) {
          return $.model
        }
        const decoded = Schema.decodeUnknownOption(PriceId)(value)
        return Option.match(decoded, {
          onNone: () => $.model,
          onSome: (id) =>
            $.set({
              ...$.model,
              selected: Option.some(id),
              session: Option.none(),
              sessionEmail: "",
              payment: Option.none(),
              summary: Option.none(),
              phase: "collect" as const,
              failure: Option.none()
            })
        })
      },
      ToggledSummary: () => $.set({ ...$.model, detailsOpen: !$.model.detailsOpen }),
      PickedPicture: ({ index }) => $.set({ ...$.model, picture: index }),
      PressedPicture: ({ x }) => $.set({ ...$.model, pictureFrom: Option.some(x) }),
      ReleasedPicture: ({ x }) => $.set(swiped($.model, x)),
      UpdatedEmail: ({ value }) => {
        const changed = value.trim() !== $.model.sessionEmail
        return $.set({
          ...$.model,
          email: value,
          emailProblem: Option.none(),
          ...(changed ? { session: Option.none(), sessionEmail: "" } : undefined)
        })
      },
      ToggledConsent: ({ checked }) =>
        $.set({ ...$.model, consent: checked, consentProblem: Option.none() }),
      PickedMethod: ({ method }) => $.set({ ...$.model, method }),
      UpdatedCardNumber: ({ value }) =>
        $.set({
          ...$.model,
          card: cardValidation($.model.today).change(
            $.model.card,
            "number",
            Redacted.make(Redacted.value(value).replaceAll(/\D/g, "").slice(0, 19))
          )
        }),
      UpdatedCardExpiry: ({ value }) =>
        $.set({
          ...$.model,
          card: cardValidation($.model.today).change($.model.card, "expiry", expiryOf(value))
        }),
      UpdatedCardSecurityCode: ({ value }) =>
        $.set({
          ...$.model,
          card: cardValidation($.model.today).change(
            $.model.card,
            "cvc",
            Redacted.make(Redacted.value(value).replaceAll(/\D/g, "").slice(0, 4))
          )
        }),
      UpdatedCardHolder: ({ value }) =>
        $.set({
          ...$.model,
          card: cardValidation($.model.today).change($.model.card, "holder", value)
        }),
      UpdatedMobileProvider: ({ provider }) => $.set({ ...$.model, provider }),
      UpdatedMobileNumber: ({ value }) =>
        $.set({ ...$.model, phone: value, phoneProblem: Option.none() }),
      SubmittedPayment: () => {
        if ($.model.phase !== "collect") {
          return $.model
        }
        const quote = Option.getOrUndefined($.model.quote)
        const price = quote === undefined ? undefined : selectedPriceOf(quote, $.model.selected)
        const currency = Option.getOrUndefined($.model.currency)
        if (
          quote === undefined ||
          price === undefined ||
          currency === undefined ||
          offeredOf(quote).length === 0
        ) {
          return $.model
        }
        const email = $.model.email.trim()
        if (email !== "" && !emailPattern.test(email)) {
          return $.set({
            ...$.model,
            emailProblem: Option.some("Enter an email like you@example.com.")
          })
        }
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
        const method = methodOf($.model)
        if (method === "card") {
          const form = cardValidation($.model.today)
          const state = form.submit($.model.card)
          if (Option.isNone(form.validate(state).value)) {
            return $.set({ ...$.model, card: state })
          }
        }
        if (method === "mobile_money") {
          const problem = phoneProblem($.model.phone)
          if (Option.isSome(problem)) {
            return $.set({ ...$.model, phoneProblem: problem })
          }
        }
        const model: PaymentPageModel = {
          ...$.model,
          emailProblem: Option.none(),
          consentProblem: Option.none(),
          failure: Option.none(),
          uncharged: false
        }
        const session = sessionReady(model)
        return session === undefined
          ? open(model, price, quote)
          : advance(model, session)
      },
      StartedSession: ({ session, email }) => {
        const model: PaymentPageModel = {
          ...$.model,
          session: Option.some(session),
          sessionEmail: email.trim(),
          failure: Option.none()
        }
        return $.model.paying
          ? advance({ ...model, phase: "submitting" as const, paying: true }, session)
          : $.set({ ...model, paying: false })
      },
      FailedSession: ({ failure }) =>
        $.set({
          ...$.model,
          phase: "collect" as const,
          paying: false,
          failure: Option.some(failure)
        }),
      LoadedSession: ({ payment, summary }) =>
        $.set({ ...withPayment($.model, payment, $.model.polling), summary: Option.some(summary) }),
      FailedLoadSession: () => $.set({ ...$.model, paying: false }),
      TokenizedCard: ({ token }) => {
        const session = sessionReady($.model)
        return session === undefined
          ? $.model
          : $.set({ ...$.model, paying: true }).run(
              ConfirmPayment.make({ id: session, method: { _tag: "card", token } })
            )
      },
      FailedTokenizeCard: ({ failure }) =>
        $.set({
          ...$.model,
          phase: "collect" as const,
          paying: false,
          failure: Option.some(failure)
        }),
      ConfirmedPayment: ({ payment }) => {
        const model = withPayment($.model, payment, true)
        const session = Option.getOrUndefined(model.session)
        return session === undefined || model.phase !== "paid"
          ? $.set(model)
          : $.set(model).run(LoadSession.make({ id: session }))
      },
      FailedConfirmPayment: ({ failure, payment }) => {
        const known = Option.getOrUndefined(payment)
        const collect = {
          ...$.model,
          phase: "collect" as const,
          paying: false,
          failure: Option.some(failure)
        }
        if (known === undefined) {
          return $.set(collect)
        }
        if (endedUncharged(known)) {
          return $.set({ ...startOver($.model), failure: Option.some(failure), uncharged: true })
        }
        const model = withPayment($.model, known, true)
        const session = Option.getOrUndefined(model.session)
        if (model.phase === "collect") {
          return $.set(collect)
        }
        return session === undefined || model.phase !== "paid"
          ? $.set(model)
          : $.set(model).run(LoadSession.make({ id: session }))
      },
      ClickedTryAgain: () => $.set(startOver($.model)),
      TickedPoll: () => {
        if ($.model.phase !== "awaiting" || !$.model.polling) {
          return $.model
        }
        if ($.model.attempts >= pollLimit) {
          return $.set({ ...$.model, polling: false })
        }
        const session = Option.getOrUndefined($.model.session)
        return session === undefined
          ? $.model
          : $.set({ ...$.model, attempts: $.model.attempts + 1 }).run(
              RefreshPayment.make({ id: session })
            )
      },
      ClickedCheckStatus: () => {
        const session = Option.getOrUndefined($.model.session)
        return session === undefined
          ? $.model
          : $.set({ ...$.model, polling: true, attempts: 0, failure: Option.none() }).run(
              RefreshPayment.make({ id: session })
            )
      },
      RefreshedPayment: ({ payment }) => {
        const model = withPayment($.model, payment, $.model.polling)
        const session = Option.getOrUndefined(model.session)
        return session === undefined || model.phase !== "paid"
          ? $.set(model)
          : $.set(model).run(LoadSession.make({ id: session }))
      },
      FailedRefreshPayment: ({ failure }) =>
        $.set({ ...$.model, failure: Option.some(failure), polling: false })
    })
  },
  subscriptions: ({ model }) => [
    model.phase === "awaiting" &&
    model.polling &&
    Subscription.make(
      "poll",
      model.attempts,
      () => Stream.fromEffect(Effect.as(Effect.sleep(pollInterval), PaymentPageMessage.TickedPoll()))
    )
  ],
  head: () => [Head.title("Pay for this product")],
  view: (h, model) => {
    const failure = Option.getOrUndefined(model.failure)
    const view = Option.getOrUndefined(model.quote)
    const selected = view === undefined ? undefined : selectedPriceOf(view, model.selected)
    const currency = Option.getOrUndefined(model.currency) ?? view?.currency ?? "USD"
    if (view === undefined) {
      return h.main.class("checkout-wait").children(
        h.div.class("wait-card").children(
          h.header.class("pay-head").children(
            h.span.class("brand-mark").attr("aria-hidden", "true").children(
              Icon(h, { name: "routing", size: 16 })
            ),
            h.span.class("brand-note").children("Payment")
          ),
          h.div.class("wait-body").children(
            failure === undefined
              ? h.div.class("panel").children(
                  h.h2.class("panel-title").children("Loading this product"),
                  h.div.class("ds-skeleton-stack").children(
                    h.span.class("ds-skeleton").style({ width: "60%" }),
                    h.span.class("ds-skeleton").style({ width: "38%" })
                  )
                )
              : FailurePanel(h, {
                  guidance: failureGuidance(failure, "load", undefined),
                  failure
                })
          )
        )
      )
    }
    return CheckoutShell(h, {
      order: orderOf(view, selected),
      detailsOpen: model.detailsOpen,
      onToggleDetails: () => PaymentPageMessage.ToggledSummary(),
      picture: model.picture,
      onPickPicture: (index) => PaymentPageMessage.PickedPicture({ index }),
      onPicturePress: (x) => PaymentPageMessage.PressedPicture({ x }),
      onPictureRelease: (x) => PaymentPageMessage.ReleasedPicture({ x }),
      currency: SelectField(h, {
        key: "currency",
        props: {
          name: "payment-currency",
          label: "Currency",
          value: currency,
          placeholder: "Currency",
          hint: "",
          invalid: "",
          compact: false,
          disabled: model.paying,
          hideLabel: true,
          items: view.currencies.map((entry) => CurrencyItem(entry.currency))
        },
        onEmit: ({ value }) => PaymentPageMessage.PickedCurrency({ value })
      }),
      extras: view.prices.length <= 1
        ? undefined
        : h.div
            .class("price-choices")
            .attr("role", "group")
            .attr("aria-label", "Prices")
            .children(
              view.prices.map((price) => PriceChoice(h, price, selected?.id === price.id))
            ),
      children: panelOf(h, model, view, selected)
    })
  }
})

const commandLayers = Layer.mergeAll(
  LoadQuote.layer,
  OpenSession.layer,
  LoadSession.layer,
  TokenizeCard.layer,
  ConfirmPayment.layer,
  RefreshPayment.layer
)

export const paymentPageComponent = (gateway: Layer.Layer<PaymentPageGateway>) =>
  PaymentPageNoDeps.pipe(Component.provide(commandLayers.pipe(Layer.provide(gateway))))
