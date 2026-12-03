import { UiSchema } from "@effect/ui"
import type { View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { Button } from "@zepay/ui/fluid/components/button"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel
} from "@zepay/ui/fluid/components/field"
import { Input } from "@zepay/ui/fluid/components/input"
import { Icon } from "./Icon.ts"
import type { IconName } from "./Icon.ts"

type Slot<M> = View.Input<M> | ((h: Html.H<M>) => View.Input<M>)

const resolveSlot = <M>(h: Html.H<M>, slot: Slot<M>): View.Input<M> =>
  typeof slot === "function" ? slot(h) : slot

const controlSize = "default"
const controlRadius = "rounded"
const iconSet = "Phosphor"

interface InputExtras {
  placeholder?: string
  describedBy?: string
  disabled?: boolean
  required?: boolean
  autoComplete?: string
  maxLength?: number
}

const inputExtras = (values: {
  readonly placeholder?: string | undefined
  readonly describedBy?: string | undefined
  readonly disabled?: boolean | undefined
  readonly required?: boolean | undefined
  readonly autoComplete?: string | undefined
  readonly maxLength?: number | undefined
}): InputExtras => {
  const extras: InputExtras = {}
  if (values.placeholder !== undefined) {
    extras.placeholder = values.placeholder
  }
  if (values.describedBy !== undefined) {
    extras.describedBy = values.describedBy
  }
  if (values.disabled !== undefined) {
    extras.disabled = values.disabled
  }
  if (values.required !== undefined) {
    extras.required = values.required
  }
  if (values.autoComplete !== undefined) {
    extras.autoComplete = values.autoComplete
  }
  if (values.maxLength !== undefined) {
    extras.maxLength = values.maxLength
  }
  return extras
}

const iconButton = <M>(h: Html.H<M>, label: string, name: IconName, press: M) =>
  Button(h, {
    children: Icon(h, { name, size: 16 }),
    label,
    variant: "ghost",
    size: "icon-compact",
    radius: controlRadius,
    onPress: press
  })

const fieldLabel = <M>(
  h: Html.H<M>,
  options: {
    readonly name: string
    readonly label: string
    readonly hideLabel?: boolean
    readonly required?: boolean
    readonly optional?: boolean
  }
) =>
  h.div.class(options.hideLabel === true ? "ds-sr" : undefined).children(
    FieldLabel(h, {
      htmlFor: options.name,
      size: controlSize,
      radius: controlRadius,
      children: [
        options.label,
        options.required === true ? h.span.class("ds-required").children("*") : undefined,
        options.optional === true ? h.span.class("ds-optional").children("optional") : undefined
      ]
    })
  )

const fieldMessage = <M>(
  h: Html.H<M>,
  name: string,
  invalid: string | undefined,
  hint: string | undefined
) =>
  invalid !== undefined
    ? FieldError(h, {
        id: `${name}-error`,
        size: controlSize,
        radius: controlRadius,
        icons: iconSet,
        errors: [{ message: invalid }]
      })
    : hint === undefined
      ? undefined
      : FieldDescription(h, {
          id: `${name}-hint`,
          size: controlSize,
          radius: controlRadius,
          children: [hint]
        })

export interface TextFieldOptions<M> {
  readonly name: string
  readonly label: string
  readonly value: string
  readonly hint?: string
  readonly invalid?: string
  readonly required?: boolean
  readonly optional?: boolean
  readonly hideLabel?: boolean
  readonly placeholder?: string
  readonly type?: "text" | "email" | "url" | "search" | "tel" | "password"
  readonly icon?: IconName
  readonly mono?: boolean
  readonly size?: "md" | "sm"
  readonly disabled?: boolean
  readonly autoComplete?: string
  readonly maxLength?: number
  readonly inputMode?: "text" | "numeric" | "decimal" | "tel" | "search" | "email" | "url"
  readonly suffix?: Slot<M>
  readonly onInput: (value: string) => M
  readonly onClear?: () => M
}

export const TextField = <M>(h: Html.H<M>, options: TextFieldOptions<M>) => {
  const invalid = options.invalid !== undefined
  const describedBy = invalid ? `${options.name}-error` : options.hint === undefined ? undefined : `${options.name}-hint`
  const control = Input(h, {
    id: options.name,
    name: options.name,
    value: options.value,
    type: options.type ?? "text",
    invalid,
    size: controlSize,
    radius: controlRadius,
    icons: iconSet,
    onInput: (value) => options.onInput(value),
    ...inputExtras({
      placeholder: options.placeholder,
      describedBy,
      disabled: options.disabled,
      required: options.required,
      autoComplete: options.autoComplete,
      maxLength: options.maxLength
    })
  })
  return Field(h, {
    size: controlSize,
    radius: controlRadius,
    invalid,
    children: [
      fieldLabel(h, {
        name: options.name,
        label: options.label,
        ...(options.hideLabel === true ? { hideLabel: true } : undefined),
        ...(options.required === true ? { required: true } : undefined),
        ...(options.optional === true ? { optional: true } : undefined)
      }),
      FieldContent(h, {
        size: controlSize,
        radius: controlRadius,
        children: [
          h.div
            .class("ds-input-line", options.mono === true && "ds-input-mono")
            .attr("data-invalid", invalid ? "true" : undefined)
            .children(
            options.icon === undefined ? undefined : Icon(h, { name: options.icon, size: 16 }),
            control,
            options.onClear === undefined || options.value === ""
              ? undefined
              : iconButton(h, `Clear ${options.label.toLowerCase()}`, "close", options.onClear()),
            options.suffix === undefined ? undefined : resolveSlot(h, options.suffix)
          )
        ]
      }),
      fieldMessage(h, options.name, options.invalid, options.hint)
    ]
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
    readonly onInput: (value: string) => M
  }
) => {
  const invalid = options.invalid !== undefined
  const describedBy = invalid ? `${options.name}-error` : options.hint === undefined ? undefined : `${options.name}-hint`
  return Field(h, {
    size: controlSize,
    radius: controlRadius,
    invalid,
    children: [
      fieldLabel(h, { name: options.name, label: options.label }),
      FieldContent(h, {
        size: controlSize,
        radius: controlRadius,
        children: [
          h.div
            .class("ds-money-line")
            .attr("data-invalid", invalid ? "true" : undefined)
            .children(
            h.span.class("ds-money-code").children(options.currency),
            Input(h, {
              id: options.name,
              name: options.name,
              value: options.value,
              type: "text",
              invalid,
              autoComplete: "off",
              size: controlSize,
              radius: controlRadius,
              icons: iconSet,
              onInput: (value) => options.onInput(value),
              ...inputExtras({ describedBy })
            })
          )
        ]
      }),
      fieldMessage(h, options.name, options.invalid, options.hint)
    ]
  })
}

export interface FileDropOptions<M> {
  readonly name: string
  readonly label: string
  readonly hint?: string
  readonly disabled?: boolean
  readonly multiple?: boolean
  readonly onFiles: (files: ReadonlyArray<File>) => M
}

/**
 * A drop zone that is also a button: the whole box takes a dragged file and
 * opens the file picker when pressed. Choosing the same file twice reports it
 * twice, because the input forgets its value after each choice.
 */
export const FileDrop = <M>(h: Html.H<M>, options: FileDropOptions<M>) =>
  h.label
    .class("ds-drop", options.disabled === true && "is-disabled")
    .attr("for", options.name)
    .dropTarget({ accepts: ["Files"], dropEffect: "copy" })
    .on("drop", ({ files }) => options.onFiles(files))
    .children(
      h.input
        .class("ds-file-input")
        .attr("id", options.name)
        .attr("name", options.name)
        .attr("type", "file")
        .attr("accept", "image/jpeg,image/png,image/webp")
        .attr("multiple", options.multiple === true ? "multiple" : undefined)
        .attr("disabled", options.disabled === true ? "true" : undefined)
        .on("change", ({ files }) => options.onFiles(files)),
      h.span.class("ds-drop-copy").children(
        h.span.class("ds-drop-title").children(options.label),
        h.span.class("ds-drop-hint").children(options.hint ?? "JPEG, PNG or WebP, up to 5 MB each.")
      )
    )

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
      onClear: () => SecretFieldMessage.UpdatedSecretInput({ value: "" }),
      suffix: iconButton(
        h,
        model.revealed ? "Hide key" : "Show key",
        model.revealed ? "eyeOff" : "eye",
        SecretFieldMessage.ToggledSecretReveal()
      ).attr("data-tip", model.revealed ? "Hide" : "Show")
    })
})

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

export const stepValue = (
  value: string,
  direction: 1 | -1,
  step: number,
  min: number,
  max: number
): string => {
  const parsed = Number(value)
  const start = Number.isFinite(parsed) ? parsed : min
  const decimals = Math.max(0, String(step).split(".")[1]?.length ?? 0)
  const next = clamp(start + direction * step, min, max)
  return decimals === 0 ? String(Math.round(next)) : next.toFixed(decimals)
}

export const NumberInput = <M>(
  h: Html.H<M>,
  options: {
    readonly name: string
    readonly label: string
    readonly value: string
    readonly hint?: string
    readonly min: number
    readonly max: number
    readonly step: number
    readonly suffix?: string
    readonly onInput: (value: string) => M
  }
) => {
  const step = (direction: 1 | -1): M =>
    options.onInput(stepValue(options.value, direction, options.step, options.min, options.max))
  return Field(h, {
    size: controlSize,
    radius: controlRadius,
    children: [
      fieldLabel(h, { name: options.name, label: options.label }),
      FieldContent(h, {
        size: controlSize,
        radius: controlRadius,
        children: [
          h.div.class("ds-input-line", "ds-number-group").children(
            Input(h, {
              id: options.name,
              name: options.name,
              value: options.value,
              type: "text",
              size: controlSize,
              radius: controlRadius,
              icons: iconSet,
              onInput: (value) => options.onInput(value),
              ...inputExtras({
                describedBy: options.hint === undefined ? undefined : `${options.name}-hint`
              })
            }),
            options.suffix === undefined || options.suffix === ""
              ? undefined
              : h.span.class("ds-number-suffix").children(options.suffix),
            h.div.class("ds-stepper").children(
              iconButton(h, `Increase ${options.label}`, "arrowUp", step(1)),
              iconButton(h, `Decrease ${options.label}`, "arrowDown", step(-1))
            )
          )
        ]
      }),
      options.hint === undefined
        ? undefined
        : FieldDescription(h, {
            id: `${options.name}-hint`,
            size: controlSize,
            radius: controlRadius,
            children: [options.hint]
          })
    ]
  })
}

export const NumberFieldMessage = UiSchema.TaggedEnum({ UpdatedNumber: { value: Schema.String } })

export type NumberFieldMessage = typeof NumberFieldMessage.Type

export const NumberFieldEvents = UiSchema.TaggedEnum({ Changed: { value: Schema.String } })

export type NumberFieldEvents = typeof NumberFieldEvents.Type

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
    NumberInput(h, {
      name: h.props.name,
      label: h.props.label,
      value: model.value,
      ...(h.props.hint === "" ? undefined : { hint: h.props.hint }),
      min: h.props.min,
      max: h.props.max,
      step: h.props.step,
      suffix: h.props.suffix,
      onInput: (value) => NumberFieldMessage.UpdatedNumber({ value })
    })
})
