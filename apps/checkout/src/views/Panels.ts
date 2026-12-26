import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { DateTime, Option } from "effect"
import type { Money, PaymentIntent } from "@zepay/domain"
import { Button, Icon, IdChip } from "@zepay/ui"
import type { CheckoutSummary } from "@zepay/api-spec"
import type { CheckoutFailure, Guidance } from "../domain/Failure.ts"
import { attemptGuidance, failureGuidance, stepLabel, unchargedAdvice } from "../domain/Failure.ts"
import { actionOf, errorOf, pollLimit, secondsLeft } from "../domain/Intent.ts"
import { moneyParts, moneyText } from "../domain/Money.ts"
import type { CheckoutModel } from "../Model.ts"
import { CheckoutMessage } from "../Messages.ts"
import { PaymentStep } from "./Payment.ts"

type H = Html.H<CheckoutMessage>

const ReceiptLine = (h: H, summary: CheckoutSummary) =>
  summary.receiptEmail === undefined
    ? undefined
    : h.p.class("pay-receipt").children(
        Icon(h, { name: "mail", size: 16 }),
        "Receipt to ",
        h.span.class("pay-receipt-value").children(summary.receiptEmail)
      )

const MoneyRun = <M>(h: Html.H<M>, money: Money) => {
  const { prefix, amount } = moneyParts(money)
  return [h.span.class("money-prefix").children(prefix), amount]
}

export const Reference = <M>(h: Html.H<M>, paymentId: string, key: string) =>
  h.div.class("reference").children(
    h.span.class("reference-label").children("Reference"),
    IdChip(h, { key, props: { value: paymentId, href: "" } })
  )

export interface FailurePanelOptions<M> {
  readonly guidance: Guidance
  readonly failure: CheckoutFailure
  /** Shown only when the guidance asks the shopper to check or retry. */
  readonly onCheckStatus?: (() => M) | undefined
}

export const FailurePanel = <M>(
  h: Html.H<M>,
  options: FailurePanelOptions<M>
): View.Input<M> => {
  const trace =
    options.failure._tag === "ApiError" ? Option.some(options.failure.traceId) : Option.none<string>()
  return h.section.class("panel panel-error").children(
    h.h2.class("panel-title").children(options.guidance.title),
    h.p.attr("role", "alert").class("panel-body").children(options.guidance.body),
    h.p.class("panel-advice").children(options.guidance.advice),
    Option.match(trace, {
      onNone: () => null,
      onSome: (value) => h.p.class("panel-trace").children("Reference ", h.code.children(value))
    }),
    (options.guidance.next === "check_status" || options.guidance.next === "retry") &&
    options.onCheckStatus !== undefined
      ? Button(h, { label: stepLabel(options.guidance.next), variant: "primary" }).on(
          "click",
          options.onCheckStatus()
        )
      : null
  )
}

export const LoadingPanel = <M>(h: Html.H<M>) =>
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
            FailurePanel(h, {
              guidance: failureGuidance(options.failed, "load", undefined),
              failure: options.failed
            }),
            options.session === undefined
              ? null
              : Reference(h, options.session, "order-reference")
          )
    )
  )

const PollLine = <M>(h: Html.H<M>, model: { readonly polling: boolean; readonly attempts: number }) =>
  model.polling
    ? h.p.attr("role", "status").class("poll").children(
      `Checking again in 2 seconds. ${secondsLeft(model.attempts)} seconds left in this check.`
    )
    : h.p.attr("role", "status").class("poll").children(
      model.attempts >= pollLimit
        ? "We stopped checking after a few tries. The payment is still pending."
        : "The payment is still pending."
    )

export interface ActionPanelOptions<M> {
  readonly payment: PaymentIntent
  readonly polling: boolean
  readonly attempts: number
  readonly failure: CheckoutFailure | undefined
  readonly onCheckStatus: () => M
}

export const ActionPanel = <M>(h: Html.H<M>, options: ActionPanelOptions<M>) => {
  const action = actionOf(options.payment)
  const inline =
    options.failure === undefined
      ? null
      : (() => {
          const guidance = failureGuidance(
            options.failure,
            "refresh",
            options.payment.amount.currency
          )
          return h.p.attr("role", "alert").class("panel-note").children(
            `${guidance.title}. ${guidance.body}`
          )
        })()

  const status = { polling: options.polling, attempts: options.attempts }
  const panel = Option.match(action, {
    onNone: () =>
      h.div.class("stack").children(
        h.h2.class("panel-title").children("Waiting for the bank"),
        h.p.class("panel-body").children(
          "The payment was sent. We are waiting for your bank's answer."
        ),
        PollLine(h, status),
        CheckStatusButton(h, options.onCheckStatus)
      ),
    onSome: (value) => {
      switch (value._tag) {
        case "redirect_to_url":
          return h.div.class("stack").children(
            h.h2.class("panel-title").children("Your bank needs to verify this payment"),
            h.p.class("panel-body").children(
              "Finish the verification on your bank's page, then come back here. This page checks the result by itself."
            ),
            h.a
              .attrs({
                href: value.url,
                rel: "noopener noreferrer",
                class: "ds-btn ds-btn-primary ds-btn-block"
              })
              .children("Continue to your bank"),
            PollLine(h, status),
            CheckStatusButton(h, options.onCheckStatus)
          )
        case "display_otp":
          return h.div.class("stack").children(
            h.h2.class("panel-title").children("Confirm the payment with your bank"),
            h.p.class("panel-body").children(value.message),
            h.p.class("panel-advice").children(
              "Enter the code where your bank asked for it. This page only waits for the bank to answer."
            ),
            inline,
            PollLine(h, status),
            CheckStatusButton(h, options.onCheckStatus)
          )
        case "await_mobile_confirmation":
          return h.div.class("stack").children(
            h.h2.class("panel-title").children("Confirm the payment on your phone"),
            h.p.class("panel-body").children(value.message),
            inline,
            PollLine(h, status),
            CheckStatusButton(h, options.onCheckStatus)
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

const CheckStatusButton = <M>(h: Html.H<M>, onCheckStatus: () => M) =>
  Button(h, { label: "Check payment status", variant: "secondary" }).on("click", onCheckStatus())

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

export const SettledPanel = <M>(
  h: Html.H<M>,
  options: { readonly payment: PaymentIntent; readonly summary: CheckoutSummary }
) => {
  const { payment, summary } = options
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

export const ClosedPanel = <M>(h: Html.H<M>, payment: PaymentIntent, onTryAgain?: () => M) => {
  const guidance = Option.match(errorOf(payment), {
    onNone: () => closedGuidance(payment),
    onSome: (value) => attemptGuidance(value, payment.amount.currency)
  })
  return h.section.class("panel panel-error").children(
    h.h2.class("panel-title").children(guidance.title),
    h.p.attr("role", "alert").class("panel-body").children(guidance.body),
    h.p.class("panel-advice").children(onTryAgain === undefined ? guidance.advice : unchargedAdvice),
    Reference(h, payment.id, "closed-reference"),
    onTryAgain === undefined
      ? undefined
      : Button(h, { label: "Try again", variant: "primary" }).on("click", onTryAgain())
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
        : FailurePanel(h, {
          guidance: failureGuidance(failure, "load", undefined),
          failure,
          onCheckStatus: () => CheckoutMessage.ClickedCheckStatus()
        })
    }
    case "declined": {
      const failure = Option.getOrUndefined(model.failure)
      return failure === undefined
        ? LoadingPanel(h)
        : FailurePanel(h, {
          guidance: failureGuidance(
            failure,
            "confirm",
            payment === undefined ? undefined : payment.amount.currency
          ),
          failure
        })
    }
    case "collect":
      return payment === undefined
        ? LoadingPanel(h)
        : h.section.class("panel").children(
          h.div.class("stack").children(
            ReceiptLine(h, summary),
            PaymentStep(h, {
              state: {
                method: model.method,
                card: model.card,
                today: model.today,
                provider: model.provider,
                phone: model.phone,
                phoneProblem: model.phoneProblem,
                presetMethod: Option.fromUndefinedOr(payment.paymentMethod)
              },
              handlers: {
                pickedMethod: (method) => CheckoutMessage.PickedMethod({ method }),
                updatedCardNumber: (value) => CheckoutMessage.UpdatedCardNumber({ value }),
                updatedCardExpiry: (value) => CheckoutMessage.UpdatedCardExpiry({ value }),
                updatedCardSecurityCode: (value) =>
                  CheckoutMessage.UpdatedCardSecurityCode({ value }),
                updatedCardHolder: (value) => CheckoutMessage.UpdatedCardHolder({ value }),
                updatedMobileProvider: (provider) =>
                  CheckoutMessage.UpdatedMobileProvider({ provider }),
                updatedMobileNumber: (value) => CheckoutMessage.UpdatedMobileNumber({ value }),
                submittedCard: () => CheckoutMessage.SubmittedCardPayment(),
                submittedMobile: () => CheckoutMessage.SubmittedMobilePayment(),
                submittedBank: () => CheckoutMessage.SubmittedBankPayment(),
                submittedPreset: () => CheckoutMessage.SubmittedPayment()
              },
              amount: payment.amount,
              interval: summary.interval,
              loading: false,
              disabled: false,
              beforeButton:
                summary.interval === undefined
                  ? undefined
                  : h.p.class("pay-consent").children(
                      `You will be charged ${moneyText(payment.amount)} every ${summary.interval} until you cancel. The merchant can charge this payment method for each renewal.`
                    )
            })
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
      return payment === undefined
        ? LoadingPanel(h)
        : ActionPanel(h, {
          payment,
          polling: model.polling,
          attempts: model.attempts,
          failure: Option.getOrUndefined(model.failure),
          onCheckStatus: () => CheckoutMessage.ClickedCheckStatus()
        })
    case "paid":
      return payment === undefined ? LoadingPanel(h) : SettledPanel(h, { payment, summary })
    case "closed":
      return payment === undefined ? LoadingPanel(h) : ClosedPanel(h, payment)
    default: {
      const unreachable: never = model.phase
      return unreachable
    }
  }
}
