import { Field, Input, NumberField as KitNumberField } from "@effect/ui-kit"
import { UiSchema, type View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { Icon } from "./Icon.ts"
import type { IconName } from "./Icon.ts"

type Slot<M> = View.Input<M> | ((h: Html.H<M>) => View.Input<M>)

const resolveSlot = <M>(h: Html.H<M>, slot: Slot<M>): View.Input<M> =>
  typeof slot === "function" ? slot(h) : slot

export interface TextFieldOptions<M> {
  readonly name: string
  readonly label: string
  readonly value: string
  readonly hint?: string
  readonly invalid?: string
  readonly required?: boolean
  readonly optional?: boolean
  readonly placeholder?: string
  readonly type?: "text" | "email" | "url" | "search" | "tel" | "password"
  readonly icon?: IconName
  readonly mono?: boolean
  readonly size?: "md" | "sm"
  readonly disabled?: boolean
  readonly autoComplete?: string
  readonly maxLength?: number
  readonly inputMode?: "text" | "numeric" | "decimal" | "tel" | "search" | "email" | "url"
  readonly prefix?: Slot<M>
  readonly suffix?: Slot<M>
  readonly onInput: (value: string) => M | undefined
  readonly onClear?: () => M
}

export const TextField = <M>(h: Html.H<M>, options: TextFieldOptions<M>) => {
  const invalid = options.invalid !== undefined
  const onClear = options.onClear
  const describedBy = invalid ? `${options.name}-error` : options.hint === undefined ? undefined : `${options.name}-hint`
  return Field(h, {
    key: `field-${options.name}`,
    props: {
      invalid,
      described: false,
      filled: options.value !== "",
      disabled: options.disabled === true
    },
    view: (field) =>
      field.root(h.div.class("ds-field")).children(
        field.label(h.label.class("ds-label")).children(
          options.label,
          options.required === true ? h.span.class("ds-required").children("*") : undefined,
          options.optional === true ? h.span.class("ds-optional").children("optional") : undefined
        ),
        h.div
          .class("ds-control", options.mono === true && "ds-input-mono")
          .attr("data-invalid", invalid ? "true" : undefined)
          .attr("data-compact", options.size === "sm" ? "true" : undefined)
          .children(
            options.icon === undefined ? undefined : Icon(h, { name: options.icon, size: 16 }),
            options.prefix === undefined ? undefined : resolveSlot(h, options.prefix),
            Input(h, {
              element: field.control(h.input),
              props: { value: options.value, disabled: options.disabled === true },
              onUpdate: ({ value }) => options.onInput(value)
            })
              .class("ds-input", options.mono === true && "ds-input-mono")
              .attr("name", options.name)
              .attr("type", options.type ?? "text")
              .attr("placeholder", options.placeholder)
              .attr("autocomplete", options.autoComplete)
              .attr("maxlength", options.maxLength === undefined ? undefined : String(options.maxLength))
              .attr("inputmode", options.inputMode)
              .attr("aria-required", options.required === true ? "true" : undefined)
              .attr("aria-describedby", describedBy)
              .attr("spellcheck", "false"),
            onClear === undefined || options.value === ""
              ? undefined
              : h.button
                  .class("ds-input-action")
                  .attr("type", "button")
                  .attr("aria-label", `Clear ${options.label.toLowerCase()}`)
                  .on("click", onClear())
                  .children(Icon(h, { name: "close", size: 16 })),
            options.suffix === undefined ? undefined : resolveSlot(h, options.suffix)
          ),
        invalid
          ? h.p.class("ds-error").attr("id", `${options.name}-error`).children(
              Icon(h, { name: "alertDiamond", size: 16 }),
              options.invalid
            )
          : options.hint === undefined
            ? undefined
            : h.p.class("ds-hint").attr("id", `${options.name}-hint`).children(options.hint)
      )
  })
}

export const MoneyField = <M>(
  h: Html.H<M>,
  options: {
    readonly name: string
    readonly label: string
    readonly currency: string
    readonly value: string
    readonly hint?: string
    readonly invalid?: string
    readonly onInput: (value: string) => M | undefined
  }
) => {
  const invalid = options.invalid !== undefined
  const describedBy = invalid ? `${options.name}-error` : options.hint === undefined ? undefined : `${options.name}-hint`
  return Field(h, {
    key: `field-${options.name}`,
    props: { invalid, described: false, filled: options.value !== "" },
    view: (field) =>
      field.root(h.div.class("ds-field")).children(
        field.label(h.label.class("ds-label")).children(options.label),
        h.div
          .class("ds-money-input")
          .attr("data-invalid", invalid ? "true" : undefined)
          .children(
            h.span.class("ds-adornment").children(
              h.span.class("ds-adornment-currency").children(options.currency)
            ),
            Input(h, {
              element: field.control(h.input),
              props: { value: options.value },
              onUpdate: ({ value }) => options.onInput(value)
            })
              .class("ds-input")
              .attr("name", options.name)
              .attr("inputmode", "decimal")
              .attr("aria-describedby", describedBy)
              .attr("autocomplete", "off")
              .attr("spellcheck", "false")
          ),
        invalid
          ? h.p.class("ds-error").attr("id", `${options.name}-error`).children(
              Icon(h, { name: "alertDiamond", size: 16 }),
              options.invalid
            )
          : options.hint === undefined
            ? undefined
            : h.p.class("ds-hint").attr("id", `${options.name}-hint`).children(options.hint)
      )
  })
}

export const SecretFieldMessage = UiSchema.TaggedEnum({
  ToggledSecretReveal: {},
  UpdatedSecretInput: { value: Schema.String }
})

export type SecretFieldMessage = typeof SecretFieldMessage.Type

export const SecretFieldEvents = UiSchema.TaggedEnum({ Updated: { value: Schema.String } })

export type SecretFieldEvents = typeof SecretFieldEvents.Type

export const SecretField = Html.component({
  name: "SecretField",
  props: Schema.Struct({
    name: Schema.String,
    label: Schema.String,
    value: Schema.String,
    hint: Schema.String,
    invalid: Schema.String,
    placeholder: Schema.String,
    autoComplete: Schema.String
  }),
  model: Schema.Struct({ revealed: Schema.Boolean }),
  message: SecretFieldMessage,
  events: SecretFieldEvents
}).make({
  init: () => ({ revealed: false }),
  update: ($, message) =>
    SecretFieldMessage.match(message, {
      ToggledSecretReveal: () => $.evolve({ revealed: (revealed) => !revealed }),
      UpdatedSecretInput: ({ value }) => $.emit(SecretFieldEvents.Updated({ value }))
    }),
  view: (h, model) =>
    TextField(h, {
      name: h.props.name,
      label: h.props.label,
      value: h.props.value,
      mono: true,
      type: model.revealed ? "text" : "password",
      autoComplete: h.props.autoComplete,
      placeholder: h.props.placeholder,
      icon: "lock",
      ...(h.props.hint === "" ? undefined : { hint: h.props.hint }),
      ...(h.props.invalid === "" ? undefined : { invalid: h.props.invalid }),
      onInput: (value) => SecretFieldMessage.UpdatedSecretInput({ value }),
      suffix: h.button
        .class("ds-input-action")
        .attr("type", "button")
        .attr("aria-label", model.revealed ? "Hide key" : "Show key")
        .attr("data-tip", model.revealed ? "Hide" : "Show")
        .on("click", SecretFieldMessage.ToggledSecretReveal())
        .children(Icon(h, { name: model.revealed ? "eyeOff" : "eye", size: 16 }))
    })
})

export const NumberFieldMessage = UiSchema.TaggedEnum({ UpdatedNumber: { value: Schema.String } })

export type NumberFieldMessage = typeof NumberFieldMessage.Type

export const NumberFieldEvents = UiSchema.TaggedEnum({ Changed: { value: Schema.String } })

export type NumberFieldEvents = typeof NumberFieldEvents.Type

const parseNumber = (value: string): number | null => {
  if (value.trim() === "") {
    return null
  }
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export const NumberField = Html.component({
  name: "NumberField",
  props: Schema.Struct({
    name: Schema.String,
    label: Schema.String,
    value: Schema.String,
    hint: Schema.String,
    min: Schema.Number,
    max: Schema.Number,
    step: Schema.Number,
    suffix: Schema.String
  }),
  model: Schema.Struct({ value: Schema.String }),
  message: NumberFieldMessage,
  events: NumberFieldEvents
}).make({
  init: ({ props }) => ({ value: props.value }),
  update: ($, message) =>
    NumberFieldMessage.match(message, {
      UpdatedNumber: ({ value }) => $.set({ value }).emit(NumberFieldEvents.Changed({ value }))
    }),
  view: (h, model) =>
    KitNumberField(h, {
      props: {
        value: parseNumber(model.value),
        min: h.props.min,
        max: h.props.max,
        step: h.props.step,
        name: h.props.name,
        locale: "en-US"
      },
      onEmit: {
        Updated: ({ value }) => NumberFieldMessage.UpdatedNumber({ value: value === null ? "" : String(value) }),
        Committed: () => NumberFieldMessage.UpdatedNumber({ value: model.value })
      },
      view: (numberField) =>
        Field(h, {
          props: { described: false, filled: model.value !== "" },
          view: (field) =>
            field.root(h.div.class("ds-field")).children(
              field.label(h.label.class("ds-label")).children(h.props.label),
              numberField.group(h.div.class("ds-control", "ds-number-group")).children(
                numberField.input(field.control(h.input.class("ds-input"))).attr("inputmode", "decimal"),
                h.props.suffix === ""
                  ? undefined
                  : h.span.class("ds-adornment").children(h.props.suffix),
                h.div.class("ds-stepper").children(
                  numberField
                    .increment({ element: h.button.attr("type", "button").attr("aria-label", `Increase ${h.props.label}`) })
                    .children(Icon(h, { name: "arrowUp", size: 16 })),
                  numberField
                    .decrement({ element: h.button.attr("type", "button").attr("aria-label", `Decrease ${h.props.label}`) })
                    .children(Icon(h, { name: "arrowDown", size: 16 }))
                )
              ),
              h.props.hint === ""
                ? undefined
                : h.p.class("ds-hint").children(h.props.hint)
            )
        })
    })
})
