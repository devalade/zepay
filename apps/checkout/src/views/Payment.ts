import type { Validation, View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { PaymentMethodKind } from "@zepay/api-spec"
import { Option, Redacted, Schema } from "effect"
import type { CurrencyCode, Money, PaymentMethod, PriceInterval } from "@zepay/domain"
import { MobileMoneyProvider, mobileMoneyProviderFor, mobileMoneyProvidersFor } from "@zepay/domain"
import { BrandMark, Button, Icon, Segmented, SelectField, TextField } from "@zepay/ui"
import { cardValidation } from "../domain/Card.ts"
import type { CardStateValue, Today } from "../domain/Card.ts"
import { methodName, providerName, providerShortName } from "../domain/Intent.ts"
import { moneyText } from "../domain/Money.ts"
import type { MethodKind } from "../Messages.ts"

/**
 * The single payment step both the payment page and a merchant's hosted
 * checkout show: one method picker, its fields, and one confirming button.
 * Each page owns only the messages; the markup and the labels live here.
 */
export interface PaymentFormState {
  readonly method: MethodKind
  readonly card: CardStateValue
  readonly today: Today
  readonly provider: MobileMoneyProvider
  readonly phone: string
  readonly phoneProblem: Option.Option<string>
  readonly presetMethod: Option.Option<PaymentMethod>
}

export interface PaymentFormHandlers<M> {
  readonly pickedMethod: (method: MethodKind) => M
  readonly updatedCardNumber: (value: Redacted.Redacted<string>) => M
  readonly updatedCardExpiry: (value: string) => M
  readonly updatedCardSecurityCode: (value: Redacted.Redacted<string>) => M
  readonly updatedCardHolder: (value: string) => M
  readonly updatedMobileProvider: (provider: MobileMoneyProvider) => M
  readonly updatedMobileNumber: (value: string) => M
  readonly submittedCard: () => M
  readonly submittedMobile: () => M
  readonly submittedBank: () => M
  readonly submittedPreset: () => M
}

export const payLabel = (amount: Money, interval: PriceInterval | undefined): string =>
  interval === undefined
    ? `Pay ${moneyText(amount)}`
    : `Subscribe · ${moneyText(amount)} / ${interval}`

type H<M> = Html.H<M>

const methodTabs = [
  { value: "card", kind: "card", label: "Card", icon: "card" },
  { value: "mobile_money", kind: "mobile_money", label: "Mobile money", icon: "mobile" },
  { value: "bank", kind: "bank_transfer", label: "Bank", icon: "bank" }
] as const

/** The methods a shopper can pick in this currency, in tab order. */
export const offeredMethods = (
  methods: ReadonlyArray<PaymentMethodKind>,
  currency: CurrencyCode
): ReadonlyArray<MethodKind> =>
  methodTabs.flatMap((tab) =>
    methods.includes(tab.kind) &&
    (tab.value !== "mobile_money" || mobileMoneyProvidersFor(currency).length > 0)
      ? [tab.value]
      : []
  )

const everyMethod: ReadonlyArray<PaymentMethodKind> = ["card", "mobile_money", "bank_transfer"]

const MethodTabs = <M>(
  h: H<M>,
  selected: MethodKind,
  onPick: (method: MethodKind) => M,
  offered: ReadonlyArray<MethodKind>
) =>
  Segmented(h, {
    label: "Payment method",
    value: selected,
    segments: methodTabs.filter((tab) => offered.includes(tab.value)),
    onPick
  })

interface FieldOptions<M> {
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
  readonly suffix?: View.Input<M> | undefined
  readonly onInput: (value: string) => M
}

const firstError = (field: Validation.Field<unknown>): string | undefined =>
  field._tag === "Invalid" ? field.errors[0] : undefined

const CardField = <M>(h: H<M>, options: FieldOptions<M>) => {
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

const PayLock = <M>(h: H<M>) =>
  h.p.class("pay-lock").children(
    Icon(h, { name: "lock", size: 16 }),
    "Payments are encrypted. Card details go straight to the vault."
  )

interface PayOptions<M> {
  readonly amount: Money
  readonly interval: PriceInterval | undefined
  readonly loading: boolean
  readonly disabled: boolean
  readonly beforeButton?: View.Input<M> | undefined
}

const PayButton = <M>(h: H<M>, options: PayOptions<M>) =>
  h.div.class("pay-submit").children(
    options.beforeButton,
    Button(h, {
      label: payLabel(options.amount, options.interval),
      type: "submit",
      variant: "primary",
      block: true,
      loading: options.loading,
      disabled: options.disabled
    }),
    PayLock(h)
  )

const cardForm = <M>(
  h: H<M>,
  state: PaymentFormState,
  handlers: PaymentFormHandlers<M>,
  pay: PayOptions<M>
) => {
  const form = cardValidation(state.today)
  const { fields } = form.validate(state.card)
  const digits = Redacted.value(fields.number.value)
  const brand = cardBrandOf(digits)
  return h.form.class("form").attr("novalidate", "").on("submit", handlers.submittedCard()).children(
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
      onInput: (value) => handlers.updatedCardNumber(Redacted.make(value))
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
        onInput: (value) => handlers.updatedCardExpiry(value)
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
        onInput: (value) => handlers.updatedCardSecurityCode(Redacted.make(value))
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
      onInput: (value) => handlers.updatedCardHolder(value)
    }),
    PayButton(h, pay)
  )
}

const mobileForm = <M>(
  h: H<M>,
  state: PaymentFormState,
  handlers: PaymentFormHandlers<M>,
  pay: PayOptions<M>
) => {
  const problem = Option.getOrUndefined(state.phoneProblem)
  const providers = mobileMoneyProvidersFor(pay.amount.currency)
  const selected = providers.includes(state.provider) ? state.provider : providers[0] ?? state.provider
  const pickedProvider = (value: string): MobileMoneyProvider =>
    mobileMoneyProviderFor(
      pay.amount.currency,
      Option.getOrUndefined(Schema.decodeUnknownOption(MobileMoneyProvider)(value)) ?? selected
    )
  return h.form.class("form").attr("novalidate", "").on("submit", handlers.submittedMobile()).children(
    h.div.class("provider-picker").children(
      h.span.class("ds-label").children("Mobile money provider"),
      providers.length === 1
        ? h.span.class("provider-static").children(
          BrandMark(h, { brand: selected, name: providerName(selected), size: 20 }),
          providerName(selected)
        )
        : SelectField(h, {
          key: `mobile-provider-${pay.amount.currency}`,
          props: {
            name: "mobile-provider",
            label: "Mobile money provider",
            value: selected,
            placeholder: "Pick a network",
            hint: "",
            invalid: "",
            compact: false,
            disabled: false,
            hideLabel: true,
            items: providers.map((provider) => ({
              value: provider,
              label: providerShortName(provider),
              logo: provider
            }))
          },
          onEmit: ({ value }) => handlers.updatedMobileProvider(pickedProvider(value))
        })
    ),
    TextField(h, {
      name: "mobile-number",
      label: "Mobile number",
      value: state.phone,
      type: "tel",
      inputMode: "tel",
      autoComplete: "tel",
      placeholder: "+234 801 234 5678",
      ...(problem === undefined ? undefined : { invalid: problem }),
      onInput: handlers.updatedMobileNumber
    }),
    PayButton(h, pay)
  )
}

const bankForm = <M>(h: H<M>, pay: PayOptions<M>, onSubmit: () => M) =>
  h.form.class("form").on("submit", onSubmit).children(
    h.div.class("preset-note").children(
      Icon(h, { name: "bank", size: 16 }),
      h.span.children(
        "Your bank's transfer details appear on the next screen and this page follows the payment for you."
      )
    ),
    PayButton(h, pay)
  )

const presetForm = <M>(
  h: H<M>,
  state: PaymentFormState,
  pay: PayOptions<M>,
  onSubmit: () => M
) =>
  h.form.class("form").on("submit", onSubmit).children(
    h.div.class("preset-note").children(
      Icon(h, { name: "checkCircle", size: 16 }),
      h.span.children(
        "You will pay with ",
        Option.match(state.presetMethod, {
          onNone: () => "the method the merchant set",
          onSome: (value) => methodName(value)
        }),
        "."
      )
    ),
    PayButton(h, pay)
  )

export interface PaymentStepOptions<M> {
  readonly state: PaymentFormState
  readonly handlers: PaymentFormHandlers<M>
  readonly amount: Money
  readonly interval: PriceInterval | undefined
  readonly loading: boolean
  readonly disabled: boolean
  /** What the seller can take; every method when the caller does not know. */
  readonly methods?: ReadonlyArray<PaymentMethodKind> | undefined
  /** The email, the consent or a failure note, drawn above the button. */
  readonly beforeButton?: View.Input<M> | undefined
}

/**
 * The whole right-hand step. A payment that already carries its method shows
 * that method instead of the picker; every other payment shows the three tabs.
 */
export const PaymentStep = <M>(h: H<M>, options: PaymentStepOptions<M>) => {
  const pay: PayOptions<M> = {
    amount: options.amount,
    interval: options.interval,
    loading: options.loading,
    disabled: options.disabled,
    beforeButton: options.beforeButton
  }
  const { state, handlers } = options
  const offered = offeredMethods(options.methods ?? everyMethod, options.amount.currency)
  const method = offered.includes(state.method) ? state.method : offered[0] ?? "card"
  return Option.match(state.presetMethod, {
    onSome: () => presetForm(h, state, pay, handlers.submittedPreset),
    onNone: () =>
      h.div.class("stack").children(
        offered.length > 1 ? MethodTabs(h, method, handlers.pickedMethod, offered) : undefined,
        method === "card"
          ? cardForm(h, state, handlers, pay)
          : method === "mobile_money"
            ? mobileForm(h, state, handlers, pay)
            : bankForm(h, pay, handlers.submittedBank)
      )
  })
}
