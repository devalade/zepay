import { Command, Component, Subscription } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { PaymentId, PaymentMethod } from "@zepay/domain"
import { Effect, Layer, Option, Redacted, Schema, Stream } from "effect"
import { CheckoutGateway } from "./api/Gateway.ts"
import { cardDigits, cardPayload, cardValidation, phoneProblem } from "./domain/Card.ts"
import type { CardPayload } from "./domain/Card.ts"
import { BadPaymentLink } from "./domain/Failure.ts"
import { pollInterval, pollLimit } from "./domain/Intent.ts"
import { CheckoutMessage } from "./Messages.ts"
import { CheckoutModel, emptyModel, withIntent } from "./Model.ts"
import { CheckoutOrder, CheckoutPanel } from "./views/Panels.ts"

const expiryOf = (value: string): string => {
  const digits = value.replaceAll(/\D/g, "").slice(0, 4)
  return digits.length <= 2 ? digits : `${digits.slice(0, 2)}/${digits.slice(2)}`
}

export class LoadPayment extends Command.Service<LoadPayment>()("checkout/LoadPayment", {
  args: { id: PaymentId },
  success: CheckoutMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* CheckoutGateway
      return ({ id }) =>
        gateway.loadPayment(id).pipe(
          Effect.match({
            onSuccess: (payment) => CheckoutMessage.SucceededLoadPayment({ payment }),
            onFailure: (failure) => CheckoutMessage.FailedLoadPayment({ failure })
          })
        )
    })
  )
}

// The card number and the security code travel as `Redacted`, so the message
// log, history and the page's own state never hold them; only the vault client
// unwraps them.
export class TokenizeCard extends Command.Service<TokenizeCard>()("checkout/TokenizeCard", {
  args: {
    number: Schema.Redacted(Schema.String),
    expMonth: Schema.Int,
    expYear: Schema.Int,
    cvc: Schema.Redacted(Schema.String),
    holder: Schema.String
  },
  success: CheckoutMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* CheckoutGateway
      return (values) => {
        const card: CardPayload = {
          number: Redacted.value(values.number),
          expMonth: values.expMonth,
          expYear: values.expYear,
          cvc: Redacted.value(values.cvc),
          holderName: values.holder.trim()
        }
        return gateway.tokenizeCard(card).pipe(
          Effect.match({
            onSuccess: (token) => CheckoutMessage.SucceededTokenizeCard({ token }),
            onFailure: (failure) => CheckoutMessage.FailedTokenizeCard({ failure })
          })
        )
      }
    })
  )
}

export class ConfirmPayment extends Command.Service<ConfirmPayment>()("checkout/ConfirmPayment", {
  args: { id: PaymentId, method: PaymentMethod },
  success: CheckoutMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* CheckoutGateway
      return ({ id, method }) =>
        gateway.confirmPayment(id, method).pipe(
          Effect.match({
            onSuccess: (payment) => CheckoutMessage.SucceededConfirmPayment({ payment }),
            onFailure: (failure) => CheckoutMessage.FailedConfirmPayment({ failure })
          })
        )
    })
  )
}

export class RefreshPayment extends Command.Service<RefreshPayment>()("checkout/RefreshPayment", {
  args: { id: PaymentId },
  success: CheckoutMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* CheckoutGateway
      return ({ id }) =>
        gateway.refreshPayment(id).pipe(
          Effect.match({
            onSuccess: (payment) => CheckoutMessage.SucceededRefreshPayment({ payment }),
            onFailure: (failure) => CheckoutMessage.FailedRefreshPayment({ failure })
          })
        )
    })
  )
}

const CheckoutDef = Html.component({
  name: "Checkout",
  props: Schema.Struct({
    paymentId: Schema.String,
    returned: Schema.Boolean,
    today: Schema.Struct({ year: Schema.Int, month: Schema.Int })
  }),
  model: CheckoutModel,
  message: CheckoutMessage
})

const submitCard = CheckoutDef.update("SubmittedCardPayment", ($) => {
  if ($.model.phase !== "collect") {
    return $.model
  }
  const form = cardValidation($.model.today)
  const state = form.submit($.model.card)
  return Option.match(form.validate(state).value, {
    onNone: () => $.set({ ...$.model, card: state }),
    onSome: (values) =>
      Option.match(cardPayload(values), {
        onNone: () => $.set({ ...$.model, card: state }),
        onSome: (card) =>
          $.set({ ...$.model, card: state, phase: "submitting" }).run(
            TokenizeCard.make({
              number: values.number,
              expMonth: card.expMonth,
              expYear: card.expYear,
              cvc: values.cvc,
              holder: values.holder
            })
          )
      })
  })
})

const submitMobile = CheckoutDef.update("SubmittedMobilePayment", ($) => {
  if ($.model.phase !== "collect") {
    return $.model
  }
  const payment = Option.getOrUndefined($.model.payment)
  if (payment === undefined) {
    return $.model
  }
  return Option.match(phoneProblem($.model.phone), {
    onSome: (problem) => $.set({ ...$.model, phoneProblem: Option.some(problem) }),
    onNone: () =>
      $.set({ ...$.model, phoneProblem: Option.none(), phase: "submitting" }).run(
        ConfirmPayment.make({
          id: payment.id,
          method: {
            _tag: "mobile_money",
            provider: $.model.provider,
            phoneNumber: $.model.phone.trim()
          }
        })
      )
  })
})

const submitPreset = CheckoutDef.update("SubmittedPayment", ($) => {
  const payment = Option.getOrUndefined($.model.payment)
  if ($.model.phase !== "collect" || payment === undefined) {
    return $.model
  }
  return payment.paymentMethod === undefined
    ? $.model
    : $.set({ ...$.model, phase: "submitting" }).run(
      ConfirmPayment.make({ id: payment.id, method: payment.paymentMethod })
    )
})

const submitCode = CheckoutDef.update("SubmittedCode", ($) => {
  if ($.model.phase !== "awaiting") {
    return $.model
  }
  const digits = $.model.code.replaceAll(/\D/g, "")
  if (digits.length !== 6) {
    return $.set({ ...$.model, codeProblem: Option.some("Enter the 6 digit code your bank sent") })
  }
  return Option.match($.model.payment, {
    onNone: () => $.model,
    onSome: (payment) =>
      $.set({ ...$.model, codeProblem: Option.none(), polling: true, attempts: 0, failure: Option.none() }).run(
        RefreshPayment.make({ id: payment.id })
      )
  })
})

const tick = CheckoutDef.update("TickedPoll", ($) => {
  if ($.model.phase !== "awaiting" || !$.model.polling) {
    return $.model
  }
  if ($.model.attempts >= pollLimit) {
    return $.set({ ...$.model, polling: false })
  }
  return Option.match($.model.payment, {
    onNone: () => $.model,
    onSome: (payment) =>
      $.set({ ...$.model, attempts: $.model.attempts + 1 }).run(RefreshPayment.make({ id: payment.id }))
  })
})

const checkStatus = CheckoutDef.update("ClickedCheckStatus", ($) => {
  const fromPayment = Option.map($.model.payment, (payment) => payment.id)
  const id = Option.isSome(fromPayment)
    ? fromPayment
    : Schema.decodeUnknownOption(PaymentId)($.props.paymentId)
  return Option.match(id, {
    onNone: () => $.model,
    onSome: (paymentId) =>
      $.set({ ...$.model, polling: true, attempts: 0, failure: Option.none() }).run(
        RefreshPayment.make({ id: paymentId })
      )
  })
})

export const CheckoutNoDeps = CheckoutDef.make({
  init: ($) => {
    const model = emptyModel($.props.today)
    return Option.match(Schema.decodeUnknownOption(PaymentId)($.props.paymentId), {
      onNone: () =>
        $.set({ ...model, phase: "load_failed", failure: Option.some(new BadPaymentLink()) }),
      onSome: (id) => $.set(model).run(LoadPayment.make({ id }))
    })
  },
  update: {
    SucceededLoadPayment: ($, { payment }) => $.set(withIntent($.model, payment, $.props.returned)),
    FailedLoadPayment: ($, { failure }) =>
      $.set({ ...$.model, phase: "load_failed", failure: Option.some(failure) }),
    PickedMethod: ($, { method }) => $.set({ ...$.model, method }),
    UpdatedCardNumber: ($, { value }) =>
      $.set({
        ...$.model,
        card: cardValidation($.model.today).change(
          $.model.card,
          "number",
          Redacted.make(cardDigits(Redacted.value(value)))
        )
      }),
    UpdatedCardExpiry: ($, { value }) =>
      $.set({
        ...$.model,
        card: cardValidation($.model.today).change($.model.card, "expiry", expiryOf(value))
      }),
    UpdatedCardSecurityCode: ($, { value }) =>
      $.set({
        ...$.model,
        card: cardValidation($.model.today).change(
          $.model.card,
          "cvc",
          Redacted.make(Redacted.value(value).replaceAll(/\D/g, "").slice(0, 4))
        )
      }),
    UpdatedCardHolder: ($, { value }) =>
      $.set({
        ...$.model,
        card: cardValidation($.model.today).change($.model.card, "holder", value)
      }),
    UpdatedMobileProvider: ($, { provider }) => $.set({ ...$.model, provider }),
    UpdatedMobileNumber: ($, { value }) =>
      $.set({ ...$.model, phone: value, phoneProblem: Option.none() }),
    SubmittedCardPayment: submitCard,
    SubmittedMobilePayment: submitMobile,
    SubmittedPayment: submitPreset,
    SucceededTokenizeCard: ($, { token }) =>
      Option.match($.model.payment, {
        onNone: () => $.model,
        onSome: (payment) =>
          $.set({ ...$.model, phase: "submitting" }).run(
            ConfirmPayment.make({ id: payment.id, method: { _tag: "card", token } })
          )
      }),
    FailedTokenizeCard: ($, { failure }) =>
      $.set({ ...$.model, phase: "declined", failure: Option.some(failure) }),
    SucceededConfirmPayment: ($, { payment }) => $.set(withIntent($.model, payment, true)),
    FailedConfirmPayment: ($, { failure }) =>
      $.set({ ...$.model, phase: "declined", failure: Option.some(failure), polling: false }),
    UpdatedCode: ($, { code }) => $.set({ ...$.model, code, codeProblem: Option.none() }),
    SubmittedCode: submitCode,
    TickedPoll: tick,
    ClickedCheckStatus: checkStatus,
    SucceededRefreshPayment: ($, { payment }) => $.set(withIntent($.model, payment, $.model.polling)),
    FailedRefreshPayment: ($, { failure }) =>
      $.set({ ...$.model, failure: Option.some(failure), polling: false })
  },
  subscriptions: ({ model }) => [
    model.phase === "awaiting" &&
    model.polling &&
    Subscription.make(
      "poll",
      model.attempts,
      () => Stream.fromEffect(Effect.as(Effect.sleep(pollInterval), CheckoutMessage.TickedPoll()))
    )
  ],
  view: (h, model) => {
    const payment = Option.getOrUndefined(model.payment)
    return h.main.class("checkout").children(
      h.div.class("sheet").children(
        h.header.class("sheet-head").children(
          h.p.class("brand").children("Zepay"),
          h.p.class("brand-note").children("Hosted checkout")
        ),
        payment === undefined
          ? h.section.class("order").children(
            h.p.class("merchant").children("Payment"),
            h.p.class("amount").children(""),
            h.p.class("description").children("Reading the payment from Zepay")
          )
          : CheckoutOrder(h, payment),
        h.div.class("pay").children(CheckoutPanel(h, model)),
        h.footer.class("sheet-foot").children(
          "Zepay handles the payment. Card details go straight to the vault and this page never stores them."
        )
      )
    )
  }
})

const commandLayers = Layer.mergeAll(
  LoadPayment.layer,
  TokenizeCard.layer,
  ConfirmPayment.layer,
  RefreshPayment.layer
)

export const checkoutComponent = (gateway: Layer.Layer<CheckoutGateway>) =>
  CheckoutNoDeps.pipe(Component.provide(commandLayers.pipe(Layer.provide(gateway))))
