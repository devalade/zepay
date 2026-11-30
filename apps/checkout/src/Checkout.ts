import { Command, Component, Subscription } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { CheckoutSessionId, PaymentMethod, mobileMoneyProviderFor } from "@zepay/domain"
import { Effect, Layer, Option, Redacted, Schema, Stream } from "effect"
import type { CheckoutSummary } from "@zepay/api-spec"
import { CheckoutGateway } from "./api/Gateway.ts"
import { cardDigits, cardPayload, cardValidation, phoneProblem } from "./domain/Card.ts"
import type { CardPayload } from "./domain/Card.ts"
import { BadPaymentLink } from "./domain/Failure.ts"
import { pollInterval, pollLimit } from "./domain/Intent.ts"
import { moneyText } from "./domain/Money.ts"
import { CheckoutMessage } from "./Messages.ts"
import { CheckoutModel, emptyModel, withIntent } from "./Model.ts"
import { CheckoutPanel, CheckoutWait } from "./views/Panels.ts"
import { CheckoutShell } from "./views/Shell.ts"
import type { OrderView } from "./views/Shell.ts"

const expiryOf = (value: string): string => {
  const digits = value.replaceAll(/\D/g, "").slice(0, 4)
  return digits.length <= 2 ? digits : `${digits.slice(0, 2)}/${digits.slice(2)}`
}

export class LoadCheckout extends Command.Service<LoadCheckout>()("checkout/LoadCheckout", {
  args: { id: CheckoutSessionId },
  success: CheckoutMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const gateway = yield* CheckoutGateway
      return ({ id }) =>
        gateway.loadCheckout(id).pipe(
          Effect.match({
            onSuccess: (view) =>
              CheckoutMessage.SucceededLoadCheckout({ payment: view.payment, summary: view.summary }),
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
    session: CheckoutSessionId,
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
        return gateway.tokenizeCard(values.session, card).pipe(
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
  args: { id: CheckoutSessionId, method: PaymentMethod },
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
  args: { id: CheckoutSessionId },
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

const sessionIdOf = (model: CheckoutModel): CheckoutSessionId | undefined => Option.getOrUndefined(model.session)

// A phone swipes the frame: a press and a release far enough apart step one
// picture, and a tap leaves the picture where it is.
const swipeDistance = 40

const swiped = (model: CheckoutModel, x: number): CheckoutModel => {
  const from = Option.getOrUndefined(model.pictureFrom)
  if (from === undefined || Math.abs(x - from) < swipeDistance) {
    return { ...model, pictureFrom: Option.none() }
  }
  const next = x < from ? model.picture + 1 : model.picture - 1
  return { ...model, picture: Math.max(next, 0), pictureFrom: Option.none() }
}

const CheckoutDef = Html.component({
  name: "Checkout",
  props: Schema.Struct({
    sessionId: Schema.String,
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
  const session = sessionIdOf($.model)
  if (session === undefined) {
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
              session,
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
  const session = sessionIdOf($.model)
  if (payment === undefined || session === undefined) {
    return $.model
  }
  return Option.match(phoneProblem($.model.phone), {
    onSome: (problem) => $.set({ ...$.model, phoneProblem: Option.some(problem) }),
    onNone: () =>
      $.set({ ...$.model, phoneProblem: Option.none(), phase: "submitting" }).run(
        ConfirmPayment.make({
          id: session,
          method: {
            _tag: "mobile_money",
            provider: mobileMoneyProviderFor(payment.amount.currency, $.model.provider),
            phoneNumber: $.model.phone.trim()
          }
        })
      )
  })
})

const submitBank = CheckoutDef.update("SubmittedBankPayment", ($) => {
  const session = sessionIdOf($.model)
  if ($.model.phase !== "collect" || session === undefined) {
    return $.model
  }
  return $.set({ ...$.model, phase: "submitting" }).run(
    ConfirmPayment.make({ id: session, method: { _tag: "bank_transfer" } })
  )
})

const submitPreset = CheckoutDef.update("SubmittedPayment", ($) => {
  const payment = Option.getOrUndefined($.model.payment)
  const session = sessionIdOf($.model)
  if ($.model.phase !== "collect" || payment === undefined || session === undefined) {
    return $.model
  }
  return payment.paymentMethod === undefined
    ? $.model
    : $.set({ ...$.model, phase: "submitting" }).run(
      ConfirmPayment.make({ id: session, method: payment.paymentMethod })
    )
})

const tick = CheckoutDef.update("TickedPoll", ($) => {
  if ($.model.phase !== "awaiting" || !$.model.polling) {
    return $.model
  }
  if ($.model.attempts >= pollLimit) {
    return $.set({ ...$.model, polling: false })
  }
  const session = sessionIdOf($.model)
  if (session === undefined) {
    return $.model
  }
  return $.set({ ...$.model, attempts: $.model.attempts + 1 }).run(RefreshPayment.make({ id: session }))
})

const checkStatus = CheckoutDef.update("ClickedCheckStatus", ($) => {
  const session = sessionIdOf($.model)
  return session === undefined
    ? $.model
    : $.set({ ...$.model, polling: true, attempts: 0, failure: Option.none() }).run(
      RefreshPayment.make({ id: session })
    )
})

const orderOf = (summary: CheckoutSummary, total: string): OrderView => {
  const interval =
    summary.interval === "year" ? "year" : summary.interval === "month" ? "month" : undefined
  const images =
    summary.images === undefined
      ? summary.imageUrl === undefined
        ? []
        : [summary.imageUrl]
      : summary.images
  return {
    sellerName: summary.sellerName,
    productName: summary.productName,
    ...(summary.description === undefined ? undefined : { description: summary.description }),
    images,
    total,
    ...(interval === undefined ? undefined : { interval }),
    lines: [{ label: summary.productName, value: total }],
    ...(summary.convertedFrom === undefined
      ? undefined
      : { convertedFrom: `Converted from ${moneyText(summary.convertedFrom)}` }),
    ...(summary.convertedRate === undefined ? undefined : { convertedRate: summary.convertedRate })
  }
}

export const CheckoutNoDeps = CheckoutDef.make({
  init: ($) => {
    const model = emptyModel($.props.today)
    const session = Schema.decodeUnknownOption(CheckoutSessionId)($.props.sessionId)
    return Option.match(session, {
      onNone: () =>
        $.set({ ...model, phase: "load_failed", failure: Option.some(new BadPaymentLink()) }),
      onSome: (id) => $.set({ ...model, session }).run(LoadCheckout.make({ id }))
    })
  },
  update: {
    SucceededLoadCheckout: ($, { payment, summary }) =>
      $.set({ ...withIntent($.model, payment, $.props.returned), summary: Option.some(summary) }),
    FailedLoadPayment: ($, { failure }) =>
      $.set({ ...$.model, phase: "load_failed", failure: Option.some(failure) }),
    ToggledSummary: ($) => $.set({ ...$.model, detailsOpen: !$.model.detailsOpen }),
    ClickedBack: ($) => {
      window.history.back()
      return $.model
    },
    PickedPicture: ($, { index }) => $.set({ ...$.model, picture: index }),
    PressedPicture: ($, { x }) => $.set({ ...$.model, pictureFrom: Option.some(x) }),
    ReleasedPicture: ($, { x }) => $.set(swiped($.model, x)),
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
    SubmittedBankPayment: submitBank,
    SubmittedPayment: submitPreset,
    SucceededTokenizeCard: ($, { token }) => {
      const session = sessionIdOf($.model)
      return session === undefined
        ? $.model
        : $.set({ ...$.model, phase: "submitting" }).run(
          ConfirmPayment.make({ id: session, method: { _tag: "card", token } })
        )
    },
    FailedTokenizeCard: ($, { failure }) =>
      $.set({ ...$.model, phase: "declined", failure: Option.some(failure) }),
    SucceededConfirmPayment: ($, { payment }) => $.set(withIntent($.model, payment, true)),
    FailedConfirmPayment: ($, { failure }) =>
      $.set({ ...$.model, phase: "declined", failure: Option.some(failure), polling: false }),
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
    const summary = Option.getOrUndefined(model.summary)
    if (payment === undefined || summary === undefined) {
      return CheckoutWait(h, {
        failed: model.phase === "load_failed" ? Option.getOrUndefined(model.failure) : undefined,
        session: Option.getOrUndefined(model.session)
      })
    }
    return CheckoutShell(h, {
      order: orderOf(summary, moneyText(payment.amount)),
      detailsOpen: model.detailsOpen,
      onToggleDetails: () => CheckoutMessage.ToggledSummary(),
      onBack: () => CheckoutMessage.ClickedBack(),
      picture: model.picture,
      onPickPicture: (index) => CheckoutMessage.PickedPicture({ index }),
      onPicturePress: (x) => CheckoutMessage.PressedPicture({ x }),
      onPictureRelease: (x) => CheckoutMessage.ReleasedPicture({ x }),
      children: CheckoutPanel(h, model, summary)
    })
  }
})

const commandLayers = Layer.mergeAll(
  LoadCheckout.layer,
  TokenizeCard.layer,
  ConfirmPayment.layer,
  RefreshPayment.layer
)

export const checkoutComponent = (gateway: Layer.Layer<CheckoutGateway>) =>
  CheckoutNoDeps.pipe(Component.provide(commandLayers.pipe(Layer.provide(gateway))))
