import type { Validation } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Option, Redacted } from "effect"
import type { MobileMoneyProvider, Money, PaymentIntent } from "@zepay/domain"
import { mobileMoneyProviders } from "@zepay/domain"
import { cardValidation } from "../domain/Card.ts"
import type { CheckoutFailure, Guidance } from "../domain/Failure.ts"
import { attemptGuidance, failureGuidance, stepLabel } from "../domain/Failure.ts"
import { actionOf, errorOf, methodName, pollLimit, providerName, secondsLeft } from "../domain/Intent.ts"
import type { CheckoutModel } from "../Model.ts"
import { CheckoutMessage } from "../Messages.ts"
import type { MethodKind } from "../Messages.ts"
import { moneyParts, shortId } from "../domain/Money.ts"

type H = Html.H<CheckoutMessage>

// The symbol keeps its own element so the stylesheet can hold it off the digits.
// Some fonts draw a currency glyph right up to the edge of its advance, and the
// two runs then read as one.
const MoneyRun = (h: H, money: Money) => {
  const { prefix, amount } = moneyParts(money)
  return [h.span.class("money-prefix").children(prefix), amount]
}

const Reference = (h: H, label: string, value: string) =>
  h.div.class("reference").children(
    h.span.class("reference-label").children(label),
    h.code.class("reference-value").children(value)
  )

const FailurePanel = (h: H, guidance: Guidance, failure: CheckoutFailure, onRefresh: boolean) => {
  const trace = failure._tag === "ApiError" ? Option.some(failure.traceId) : Option.none<string>()
  return h.section.class("panel panel-error").children(
    h.h2.class("panel-title").children(guidance.title),
    h.p.attr("role", "alert").class("panel-body").children(guidance.body),
    h.p.class("panel-advice").children(guidance.advice),
    Option.match(trace, {
      onNone: () => null,
      onSome: (value) => Reference(h, "Reference", value)
    }),
    (guidance.next === "check_status" || guidance.next === "retry") && onRefresh
      ? h.button.attr("type", "button").class("button").on("click", CheckoutMessage.ClickedCheckStatus()).children(
        stepLabel(guidance.next)
      )
      : null
  )
}

const LoadingPanel = (h: H) =>
  h.section.class("panel").children(
    h.h2.class("panel-title").children("Loading this payment"),
    h.p.attr("role", "status").class("panel-body").children("One moment while the payment is read.")
  )

export const CheckoutOrder = (h: H, payment: PaymentIntent) =>
  h.section.class("order").children(
    h.p.class("merchant").children("Payment to ", h.span.class("mono").children(shortId(payment.merchantId))),
    h.p.class("amount").children(...MoneyRun(h, payment.amount)),
    Option.match(Option.fromUndefinedOr(payment.description), {
      onNone: () => null,
      onSome: (description) => h.p.class("description").children(description)
    }),
    Reference(h, "Reference", shortId(payment.id))
  )

const MethodTabs = (h: H, selected: MethodKind) => {
  const tab = (method: MethodKind, label: string) =>
    h.button.attrs({ type: "button", "aria-pressed": method === selected ? "true" : "false" })
      .class("tab", method === selected && "tab-active")
      .on("click", CheckoutMessage.PickedMethod({ method }))
      .children(label)
  return h.div.attr("role", "group").attr("aria-label", "Payment method").class("tabs").children(
    tab("card", "Card"),
    tab("mobile_money", "Mobile money")
  )
}

interface FieldOptions {
  readonly id: string
  readonly label: string
  readonly value: string
  readonly field: Validation.Field<unknown>
  readonly autoComplete: string
  readonly inputMode?: "numeric" | "text" | undefined
  readonly maxLength?: number | undefined
  readonly type?: string | undefined
  readonly onInput: (value: string) => CheckoutMessage
}

const Field = (h: H, options: FieldOptions) => {
  const invalid = options.field._tag === "Invalid"
  const errors = invalid ? options.field.errors : []
  return h.div.class("field").children(
    h.label.attr("for", options.id).children(options.label),
    h.input.attrs({
      id: options.id,
      name: options.id,
      type: options.type ?? "text",
      inputmode: options.inputMode,
      autocomplete: options.autoComplete,
      maxlength: options.maxLength === undefined ? undefined : String(options.maxLength),
      "aria-invalid": invalid ? "true" : undefined,
      "aria-describedby": invalid ? `${options.id}-error` : undefined
    }).value(options.value).on("input", ({ value }) => options.onInput(value)),
    invalid
      ? h.ul.attr("id", `${options.id}-error`).class("field-errors").children(
        errors.map((error) => h.li.children(error))
      )
      : null
  )
}

const CardForm = (h: H, model: CheckoutModel, payment: PaymentIntent) => {
  const form = cardValidation(model.today)
  const { fields } = form.validate(model.card)
  return h.form.attr("novalidate", "").class("form").on("submit", CheckoutMessage.SubmittedCardPayment()).children(
    Field(h, {
      id: "card-number",
      label: "Card number",
      value: Redacted.value(fields.number.value),
      field: fields.number,
      autoComplete: "cc-number",
      inputMode: "numeric",
      maxLength: 19,
      onInput: (value) => CheckoutMessage.UpdatedCardNumber({ value: Redacted.make(value) })
    }),
    h.div.class("row").children(
      Field(h, {
        id: "card-expiry",
        label: "Expiry (MM/YY)",
        value: fields.expiry.value,
        field: fields.expiry,
        autoComplete: "cc-exp",
        inputMode: "numeric",
        maxLength: 5,
        onInput: (value) => CheckoutMessage.UpdatedCardExpiry({ value })
      }),
      Field(h, {
        id: "card-security-code",
        label: "Security code",
        value: Redacted.value(fields.cvc.value),
        field: fields.cvc,
        autoComplete: "cc-csc",
        inputMode: "numeric",
        maxLength: 4,
        onInput: (value) => CheckoutMessage.UpdatedCardSecurityCode({ value: Redacted.make(value) })
      })
    ),
    Field(h, {
      id: "card-holder",
      label: "Name on card",
      value: fields.holder.value,
      field: fields.holder,
      autoComplete: "cc-name",
      maxLength: 64,
      onInput: (value) => CheckoutMessage.UpdatedCardHolder({ value })
    }),
    h.button.attr("type", "submit").class("button primary").children("Pay ", ...MoneyRun(h, payment.amount))
  )
}

const MobileForm = (h: H, model: CheckoutModel, payment: PaymentIntent) => {
  const provider = (candidate: MobileMoneyProvider) =>
    h.button.attrs({ type: "button", "aria-pressed": candidate === model.provider ? "true" : "false" })
      .class("chip", candidate === model.provider && "chip-active")
      .on("click", CheckoutMessage.UpdatedMobileProvider({ provider: candidate }))
      .children(providerName(candidate))
  return h.form.attr("novalidate", "").class("form").on("submit", CheckoutMessage.SubmittedMobilePayment()).children(
    h.fieldset.class("providers").children(
      h.legend.children("Mobile money provider"),
      h.div.class("chips").children(mobileMoneyProviders.map(provider))
    ),
    h.div.class("field").children(
      h.label.attr("for", "mobile-number").children("Mobile number"),
      h.input.attrs({
        id: "mobile-number",
        name: "mobile-number",
        type: "tel",
        inputmode: "tel",
        autocomplete: "tel",
        "aria-invalid": Option.isSome(model.phoneProblem) ? "true" : undefined
      }).value(model.phone).on("input", ({ value }) => CheckoutMessage.UpdatedMobileNumber({ value })),
      Option.match(model.phoneProblem, {
        onNone: () => null,
        onSome: (problem) => h.p.class("field-errors").children(problem)
      })
    ),
    h.button.attr("type", "submit").class("button primary").children("Pay ", ...MoneyRun(h, payment.amount))
  )
}

const PresetMethodForm = (h: H, payment: PaymentIntent) => {
  const method = Option.fromUndefinedOr(payment.paymentMethod)
  return h.form.class("form").on("submit", CheckoutMessage.SubmittedPayment()).children(
    h.p.class("panel-body").children(
      "This payment is ready to go through with ",
      Option.match(method, {
        onNone: () => "the method the merchant set",
        onSome: (value) => methodName(value)
      }),
      "."
    ),
    h.button.attr("type", "submit").class("button primary").children("Pay ", ...MoneyRun(h, payment.amount))
  )
}

const PollLine = (h: H, model: CheckoutModel) =>
  model.polling
    ? h.p.attr("role", "status").class("poll").children(
      `Checking again in 2 seconds. ${secondsLeft(model.attempts)} seconds left in this check.`
    )
    : h.p.attr("role", "status").class("poll").children(
      model.attempts >= pollLimit
        ? "We stopped checking after a few tries. The payment is still pending."
        : "The payment is still pending."
    )

const CheckStatusButton = (h: H) =>
  h.button.attr("type", "button").class("button").on("click", CheckoutMessage.ClickedCheckStatus()).children(
    "Check payment status"
  )

const ActionPanel = (h: H, model: CheckoutModel, payment: PaymentIntent) => {
  const action = actionOf(payment)
  const failure = model.failure
  const inline = Option.match(failure, {
    onNone: () => null,
    onSome: (value) => {
      const guidance = failureGuidance(value, "refresh", payment.amount.currency)
      return h.p.attr("role", "alert").class("panel-note").children(`${guidance.title}. ${guidance.body}`)
    }
  })

  const codeInput = h.form.attr("novalidate", "").class("form").on(
    "submit",
    CheckoutMessage.SubmittedCode()
  ).children(
    h.div.class("field").children(
      h.label.attr("for", "verification-code").children("Verification code"),
      h.input.attrs({
        id: "verification-code",
        name: "verification-code",
        type: "text",
        inputmode: "numeric",
        autocomplete: "one-time-code",
        maxlength: "8",
        "aria-invalid": Option.isSome(model.codeProblem) ? "true" : undefined
      }).value(model.code).on("input", ({ value }) => CheckoutMessage.UpdatedCode({ code: value })),
      Option.match(model.codeProblem, {
        onNone: () => null,
        onSome: (problem) => h.p.class("field-errors").children(problem)
      })
    ),
    h.button.attr("type", "submit").class("button primary").children("Verify code")
  )

  const panel = Option.match(action, {
    onNone: () => h.div.class("stack").children(
      h.h2.class("panel-title").children("Waiting for the bank"),
      h.p.class("panel-body").children("The payment was sent and we are waiting for the final answer."),
      PollLine(h, model),
      CheckStatusButton(h)
    ),
    onSome: (value) => {
      switch (value._tag) {
        case "redirect_to_url":
          return h.div.class("stack").children(
            h.h2.class("panel-title").children("Your bank needs to verify this payment"),
            h.p.class("panel-body").children(
              "Finish the verification on your bank's page, then come back here. This page checks the result by itself."
            ),
            h.a.attrs({ href: value.url, rel: "noopener noreferrer", class: "button primary" }).children(
              "Continue to your bank"
            ),
            PollLine(h, model),
            CheckStatusButton(h)
          )
        case "display_otp":
          return h.div.class("stack").children(
            h.h2.class("panel-title").children("Enter the code from your bank"),
            h.p.class("panel-body").children(value.message),
            codeInput,
            inline,
            PollLine(h, model),
            CheckStatusButton(h)
          )
        case "await_mobile_confirmation":
          return h.div.class("stack").children(
            h.h2.class("panel-title").children("Confirm the payment on your phone"),
            h.p.class("panel-body").children(value.message),
            inline,
            PollLine(h, model),
            CheckStatusButton(h)
          )
        default: {
          const unreachable: never = value
          return unreachable
        }
      }
    }
  })

  return h.section.class("panel").children(panel)
}

const SettledPanel = (h: H, payment: PaymentIntent) => {
  const title = payment.state === "requires_capture" ? "Payment authorised" : "Payment complete"
  const body = payment.state === "requires_capture"
    ? "The merchant will capture this payment. Nothing else is needed from you."
    : "The merchant has been paid."
  return h.section.class("panel panel-done").children(
    h.h2.class("panel-title").children(title),
    h.p.attr("role", "status").class("panel-body").children(body),
    h.p.class("amount").children(...MoneyRun(h, payment.amount)),
    Reference(h, "Reference", shortId(payment.id))
  )
}

const closedGuidance = (payment: PaymentIntent): Guidance =>
  payment.state === "canceled"
    ? {
      title: "This payment was cancelled",
      body: "The merchant cancelled the payment before it was completed.",
      advice: "Ask the merchant for a new payment link.",
      next: "new_link"
    }
    : {
      title: "This payment failed",
      body: "The payment did not go through.",
      advice: "Ask the merchant for a new payment link.",
      next: "new_link"
    }

const ClosedPanel = (h: H, payment: PaymentIntent) => {
  const guidance = Option.match(errorOf(payment), {
    onNone: () => closedGuidance(payment),
    onSome: (value) => attemptGuidance(value, payment.amount.currency)
  })
  return h.section.class("panel panel-error").children(
    h.h2.class("panel-title").children(guidance.title),
    h.p.attr("role", "alert").class("panel-body").children(guidance.body),
    h.p.class("panel-advice").children(guidance.advice),
    Reference(h, "Reference", shortId(payment.id))
  )
}

export const CheckoutPanel = (h: H, model: CheckoutModel) => {
  const payment = Option.getOrUndefined(model.payment)
  switch (model.phase) {
    case "loading":
      return LoadingPanel(h)
    case "load_failed": {
      const failure = Option.getOrUndefined(model.failure)
      return failure === undefined
        ? LoadingPanel(h)
        : FailurePanel(h, failureGuidance(failure, "load", undefined), failure, true)
    }
    case "declined": {
      const failure = Option.getOrUndefined(model.failure)
      return failure === undefined
        ? LoadingPanel(h)
        : FailurePanel(
          h,
          failureGuidance(failure, "confirm", payment === undefined ? undefined : payment.amount.currency),
          failure,
          false
        )
    }
    case "collect":
      return payment === undefined
        ? LoadingPanel(h)
        : h.section.class("panel").children(
          payment.paymentMethod === undefined
            ? h.div.children(
              h.h2.class("panel-title").children("How do you want to pay?"),
              MethodTabs(h, model.method),
              model.method === "card" ? CardForm(h, model, payment) : MobileForm(h, model, payment)
            )
            : h.div.children(
              h.h2.class("panel-title").children("Confirm this payment"),
              PresetMethodForm(h, payment)
            )
        )
    case "submitting":
      return h.section.class("panel").children(
        h.h2.class("panel-title").children("Contacting your bank"),
        h.p.attr("role", "status").class("panel-body").children(
          "Keep this page open while the payment is sent. It usually takes a few seconds."
        )
      )
    case "awaiting":
      return payment === undefined ? LoadingPanel(h) : ActionPanel(h, model, payment)
    case "paid":
      return payment === undefined ? LoadingPanel(h) : SettledPanel(h, payment)
    case "closed":
      return payment === undefined ? LoadingPanel(h) : ClosedPanel(h, payment)
    default: {
      const unreachable: never = model.phase
      return unreachable
    }
  }
}
