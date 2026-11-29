import type { Validation, View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { DateTime, Option, Redacted } from "effect"
import type { MobileMoneyProvider, Money, PaymentIntent } from "@zepay/domain"
import { mobileMoneyProviders } from "@zepay/domain"
import { Button, Icon, IdChip, Segmented, TextField } from "@zepay/ui"
import type { CheckoutSummary } from "@zepay/api-spec"
import { cardValidation } from "../domain/Card.ts"
import type { CheckoutFailure, Guidance } from "../domain/Failure.ts"
import { attemptGuidance, failureGuidance, stepLabel } from "../domain/Failure.ts"
import { actionOf, errorOf, methodName, pollLimit, providerShortName, secondsLeft } from "../domain/Intent.ts"
import type { CheckoutModel } from "../Model.ts"
import { CheckoutMessage } from "../Messages.ts"
import type { MethodKind } from "../Messages.ts"
import { moneyParts, moneyText } from "../domain/Money.ts"

type H = Html.H<CheckoutMessage>

const payLabel = (payment: PaymentIntent, summary: CheckoutSummary): string =>
  summary.interval === undefined
    ? `Pay ${moneyText(payment.amount)}`
    : `Subscribe · ${moneyText(payment.amount)} / ${summary.interval}`

const consentText = (payment: PaymentIntent, summary: CheckoutSummary): string | undefined =>
  summary.interval === undefined
    ? undefined
    : `You will be charged ${moneyText(payment.amount)} every ${summary.interval} until you cancel. The merchant can charge this payment method for each renewal.`

const PayButton = (h: H, payment: PaymentIntent, summary: CheckoutSummary) =>
  h.div.class("pay-submit").children(
    consentText(payment, summary) === undefined
      ? undefined
      : h.p.class("pay-consent").children(consentText(payment, summary)),
    Button(h, {
      label: payLabel(payment, summary),
      type: "submit",
      variant: "primary",
      block: true
    }),
    h.p.class("pay-lock").children(
      Icon(h, { name: "lock", size: 16 }),
      "Payments are encrypted. Card details go straight to the vault."
    )
  )

const ReceiptLine = (h: H, summary: CheckoutSummary) =>
  summary.receiptEmail === undefined
    ? undefined
    : h.p.class("pay-receipt").children(
        Icon(h, { name: "mail", size: 16 }),
        "Receipt to ",
        h.span.class("pay-receipt-value").children(summary.receiptEmail)
      )

const MoneyRun = (h: H, money: Money) => {
  const { prefix, amount } = moneyParts(money)
  return [h.span.class("money-prefix").children(prefix), amount]
}

const Reference = (h: H, paymentId: string, key: string) =>
  h.div.class("reference").children(
    h.span.class("reference-label").children("Reference"),
    IdChip(h, { key, props: { value: paymentId, href: "" } })
  )

const FailurePanel = (h: H, guidance: Guidance, failure: CheckoutFailure, onRefresh: boolean) => {
  const trace = failure._tag === "ApiError" ? Option.some(failure.traceId) : Option.none<string>()
  return h.section.class("panel panel-error").children(
    h.h2.class("panel-title").children(guidance.title),
    h.p.attr("role", "alert").class("panel-body").children(guidance.body),
    h.p.class("panel-advice").children(guidance.advice),
    Option.match(trace, {
      onNone: () => null,
      onSome: (value) => h.p.class("panel-trace").children("Reference ", h.code.children(value))
    }),
    (guidance.next === "check_status" || guidance.next === "retry") && onRefresh
      ? Button(h, { label: stepLabel(guidance.next), variant: "primary" }).on(
          "click",
          CheckoutMessage.ClickedCheckStatus()
        )
      : null
  )
}

const LoadingPanel = (h: H) =>
  h.section.class("panel").children(
    h.h2.class("panel-title").children("Loading this payment"),
    h.p.attr("role", "status").class("panel-body").children("One moment."),
    h.div.class("ds-skeleton-stack").children(
      h.span.class("ds-skeleton").style({ width: "70%" }),
      h.span.class("ds-skeleton").style({ width: "45%" })
    )
  )

// Until the session reads, the page shows its own mark and a skeleton rather
// than a half-empty order panel. A link that cannot be read names the
// reference instead, so the shopper can give the merchant something to look up.
export const CheckoutWait = (
  h: H,
  options: { readonly failed: CheckoutFailure | undefined; readonly session: string | undefined }
) =>
  h.main.class("checkout-wait").children(
    h.div.class("wait-card").children(
      h.header.class("pay-head").children(
        h.span.class("brand-mark").attr("aria-hidden", "true").children(
          Icon(h, { name: "routing", size: 16 })
        ),
        h.span.class("brand-note").children("Secure checkout")
      ),
      options.failed === undefined
        ? h.div.class("wait-body").children(
            h.p.attr("role", "status").class("panel-body").children("Reading the payment"),
            h.div.class("ds-skeleton-stack").children(
              h.span.class("ds-skeleton").style({ width: "70%" }),
              h.span.class("ds-skeleton").style({ width: "45%" })
            )
          )
        : h.div.class("wait-body").children(
            h.p.class("panel-body").children("This payment could not be loaded"),
            FailurePanel(
              h,
              failureGuidance(options.failed, "load", undefined),
              options.failed,
              false
            ),
            options.session === undefined
              ? null
              : Reference(h, options.session, "order-reference")
          )
    )
  )

const MethodTabs = (h: H, selected: MethodKind) =>
  Segmented(h, {
    label: "Payment method",
    value: selected,
    segments: [
      { value: "card" as const, label: "Card", icon: "card" },
      { value: "mobile_money" as const, label: "Mobile money", icon: "mobile" },
      { value: "bank" as const, label: "Bank", icon: "bank" }
    ],
    onPick: (method) => CheckoutMessage.PickedMethod({ method })
  })

interface FieldOptions {
  readonly id: string
  readonly label: string
  readonly value: string
  readonly field: Validation.Field<unknown>
  readonly autoComplete: string
  readonly inputMode?: "numeric" | "text" | undefined
  readonly maxLength?: number | undefined
  readonly type?: string | undefined
  readonly hint?: string
  readonly placeholder?: string
  readonly suffix?: View.Input<CheckoutMessage> | undefined
  readonly onInput: (value: string) => CheckoutMessage
}

const firstError = (field: Validation.Field<unknown>): string | undefined =>
  field._tag === "Invalid" ? field.errors[0] : undefined

const CardField = (h: H, options: FieldOptions) => {
  const invalid = firstError(options.field)
  return TextField(h, {
    name: options.id,
    label: options.label,
    value: options.value,
    type: options.type === "password" ? "password" : options.type === "tel" ? "tel" : "text",
    autoComplete: options.autoComplete,
    ...(options.inputMode === undefined ? undefined : { inputMode: options.inputMode }),
    ...(options.maxLength === undefined ? undefined : { maxLength: options.maxLength }),
    ...(options.suffix === undefined ? undefined : { suffix: options.suffix }),
    placeholder: options.placeholder ?? options.label,
    ...(invalid === undefined ? undefined : { invalid }),
    ...(options.hint === undefined ? undefined : { hint: options.hint }),
    onInput: options.onInput
  })
}

// The groups a shopper expects while typing; the digits themselves never leave
// the form, so spacing is presentation only.
const cardNumberText = (digits: string): string => digits.replaceAll(/(\d{4})(?=\d)/gu, "$1 ")

const cardBrandOf = (digits: string): string | undefined =>
  /^4/u.test(digits)
    ? "Visa"
    : /^(5[1-5]|2[2-7])/u.test(digits)
      ? "Mastercard"
      : /^3[47]/u.test(digits)
        ? "Amex"
        : /^(506|650|628)/u.test(digits)
          ? "Verve"
          : undefined

const CardForm = (h: H, model: CheckoutModel, payment: PaymentIntent, summary: CheckoutSummary) => {
  const form = cardValidation(model.today)
  const { fields } = form.validate(model.card)
  const digits = Redacted.value(fields.number.value)
  const brand = cardBrandOf(digits)
  return h.form.attr("novalidate", "").class("form").on("submit", CheckoutMessage.SubmittedCardPayment()).children(
    CardField(h, {
      id: "card-number",
      label: "Card number",
      placeholder: "1234 1234 1234 1234",
      value: cardNumberText(digits),
      field: fields.number,
      autoComplete: "cc-number",
      inputMode: "numeric",
      maxLength: 19,
      ...(brand === undefined ? undefined : { suffix: h.span.class("card-brand").children(brand) }),
      onInput: (value) => CheckoutMessage.UpdatedCardNumber({ value: Redacted.make(value) })
    }),
    h.div.class("row").children(
      CardField(h, {
        id: "card-expiry",
        label: "Expiry (MM/YY)",
        placeholder: "MM/YY",
        value: fields.expiry.value,
        field: fields.expiry,
        autoComplete: "cc-exp",
        inputMode: "numeric",
        maxLength: 5,
        onInput: (value) => CheckoutMessage.UpdatedCardExpiry({ value })
      }),
      CardField(h, {
        id: "card-security-code",
        label: "Security code",
        placeholder: "CVC",
        value: Redacted.value(fields.cvc.value),
        field: fields.cvc,
        autoComplete: "cc-csc",
        inputMode: "numeric",
        maxLength: 4,
        onInput: (value) => CheckoutMessage.UpdatedCardSecurityCode({ value: Redacted.make(value) })
      })
    ),
    CardField(h, {
      id: "card-holder",
      label: "Name on card",
      placeholder: "Ada Lovelace",
      value: fields.holder.value,
      field: fields.holder,
      autoComplete: "cc-name",
      maxLength: 64,
      onInput: (value) => CheckoutMessage.UpdatedCardHolder({ value })
    }),
    PayButton(h, payment, summary)
  )
}

const MobileForm = (h: H, model: CheckoutModel, payment: PaymentIntent, summary: CheckoutSummary) => {
  const problem = Option.getOrUndefined(model.phoneProblem)
  return h.form.attr("novalidate", "").class("form").on("submit", CheckoutMessage.SubmittedMobilePayment()).children(
    h.div.class("provider-picker").children(
      h.span.class("ds-label").children("Mobile money provider"),
      Segmented(h, {
        label: "Mobile money provider",
        value: model.provider,
        segments: mobileMoneyProviders.map((provider: MobileMoneyProvider) => ({
          value: provider,
          label: providerShortName(provider),
          icon: "mobile" as const
        })),
        onPick: (provider) => CheckoutMessage.UpdatedMobileProvider({ provider })
      })
    ),
    TextField(h, {
      name: "mobile-number",
      label: "Mobile number",
      value: model.phone,
      type: "tel",
      inputMode: "tel",
      autoComplete: "tel",
      placeholder: "+234 801 234 5678",
      ...(problem === undefined ? undefined : { invalid: problem }),
      onInput: (value) => CheckoutMessage.UpdatedMobileNumber({ value })
    }),
    PayButton(h, payment, summary)
  )
}

const BankForm = (h: H, payment: PaymentIntent, summary: CheckoutSummary) =>
  h.form.class("form").on("submit", CheckoutMessage.SubmittedBankPayment()).children(
    h.div.class("preset-note").children(
      Icon(h, { name: "bank", size: 16 }),
      h.span.children(
        "Your bank's transfer details appear on the next screen and this page follows the payment for you."
      )
    ),
    PayButton(h, payment, summary)
  )

const PresetMethodForm = (h: H, payment: PaymentIntent, summary: CheckoutSummary) => {
  const method = Option.fromUndefinedOr(payment.paymentMethod)
  return h.form.class("form").on("submit", CheckoutMessage.SubmittedPayment()).children(
    h.div.class("preset-note").children(
      Icon(h, { name: "checkCircle", size: 16 }),
      h.span.children(
        "You will pay with ",
        Option.match(method, {
          onNone: () => "the method the merchant set",
          onSome: (value) => methodName(value)
        }),
        "."
      )
    ),
    PayButton(h, payment, summary)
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
  Button(h, { label: "Check payment status", variant: "secondary" }).on(
    "click",
    CheckoutMessage.ClickedCheckStatus()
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

  const panel = Option.match(action, {
    onNone: () => h.div.class("stack").children(
      h.h2.class("panel-title").children("Waiting for the bank"),
      h.p.class("panel-body").children("The payment was sent. We are waiting for your bank's answer."),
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
            h.a.attrs({ href: value.url, rel: "noopener noreferrer", class: "ds-btn ds-btn-primary ds-btn-block" }).children(
              "Continue to your bank"
            ),
            PollLine(h, model),
            CheckStatusButton(h)
          )
        case "display_otp":
          return h.div.class("stack").children(
            h.h2.class("panel-title").children("Confirm the payment with your bank"),
            h.p.class("panel-body").children(value.message),
            h.p.class("panel-advice").children(
              "Enter the code where your bank asked for it. This page only waits for the bank to answer."
            ),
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

const renewalText = (summary: CheckoutSummary): string | undefined => {
  if (summary.interval === undefined || summary.renewsAt === undefined) {
    return undefined
  }
  const date = new Date(DateTime.toEpochMillis(summary.renewsAt))
  const day = new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(date)
  return `Next renewal on ${day}`
}

const SettledPanel = (h: H, payment: PaymentIntent, summary: CheckoutSummary) => {
  const authorised = payment.state === "requires_capture"
  const renewal = renewalText(summary)
  return h.section.class("panel", "panel-done").children(
    h.div.class("panel-check").children(Icon(h, { name: "checkCircle", size: 20 })),
    h.h2.class("panel-title").children(authorised ? "Payment authorised" : "Payment received"),
    authorised
      ? h.p.attr("role", "status").class("panel-body").children(
          "The merchant will capture this payment. Nothing else is needed from you."
        )
      : undefined,
    h.p.class("amount").children(...MoneyRun(h, payment.amount)),
    Reference(h, payment.id, "settled-reference"),
    renewal === undefined
      ? undefined
      : h.div.class("renewal").children(
          h.p.class("panel-body").children(renewal),
          summary.manageUrl === undefined
            ? undefined
            : h.a.class("ds-btn ds-btn-secondary").attr("href", summary.manageUrl).children(
                "Manage subscription"
              )
        )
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
    Reference(h, payment.id, "closed-reference")
  )
}

export const CheckoutPanel = (h: H, model: CheckoutModel, summary: CheckoutSummary) => {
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
            ? h.div.class("stack").children(
              ReceiptLine(h, summary),
              MethodTabs(h, model.method),
              model.method === "card"
                ? CardForm(h, model, payment, summary)
                : model.method === "mobile_money"
                  ? MobileForm(h, model, payment, summary)
                  : BankForm(h, payment, summary)
            )
            : h.div.class("stack").children(
              ReceiptLine(h, summary),
              PresetMethodForm(h, payment, summary)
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
      return payment === undefined ? LoadingPanel(h) : SettledPanel(h, payment, summary)
    case "closed":
      return payment === undefined ? LoadingPanel(h) : ClosedPanel(h, payment)
    default: {
      const unreachable: never = model.phase
      return unreachable
    }
  }
}
