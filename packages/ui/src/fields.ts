import { Component, Mount, UiSchema } from "@effect/ui"
import type { View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { Icon } from "./Icon.ts"
import type { IconName } from "./Icon.ts"

type Slot<M> = View.Input<M> | ((h: Html.H<M>) => View.Input<M>)

const resolveSlot = <M>(h: Html.H<M>, slot: Slot<M>): View.Input<M> =>
  typeof slot === "function" ? slot(h) : slot

// On a phone the button that finds the error can be far below the field.
export const RevealError = Mount.make(
  "RevealError",
  {},
  (node: HTMLElement) =>
    Effect.sync(() => {
      const { left, top, bottom } = node.getBoundingClientRect()
      const shown = node.contains(document.elementFromPoint(left + 1, (top + bottom) / 2))
      if (!shown) {
        node.scrollIntoView({ block: "center" })
      }
    }).pipe(Effect.as(Component.noop))
)

export interface TextFieldOptions<M> {
  readonly name: string
  readonly label: string
  readonly value: string
  readonly hint?: string
  readonly invalid?: string
  /** Scrolls a new error into view. For long forms checked on submit, not while typing. */
  readonly revealInvalid?: boolean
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
  return h.div.class("ds-field").children(
    h.label
      .class(options.hideLabel === true ? "ds-sr" : "ds-label")
      .attr("for", options.name)
      .children(
        options.label,
        options.required === true ? h.span.class("ds-required").children("*") : undefined,
        options.optional === true ? h.span.class("ds-optional").children("optional") : undefined
      ),
    h.div
      .class("ds-control", options.mono === true && "ds-input-mono")
      .attr("data-invalid", invalid ? "true" : undefined)
      .attr("data-disabled", options.disabled === true ? "true" : undefined)
      .attr("data-compact", options.size === "sm" ? "true" : undefined)
      .children(
        options.icon === undefined ? undefined : Icon(h, { name: options.icon, size: 16 }),
        h.input
          .class("ds-input", options.mono === true && "ds-input-mono")
          .attrs({
            id: options.name,
            name: options.name,
            type: options.type ?? "text",
            value: options.value,
            placeholder: options.placeholder,
            autocomplete: options.autoComplete,
            maxlength: options.maxLength === undefined ? undefined : String(options.maxLength),
            inputmode: options.inputMode,
            "aria-required": options.required === true ? "true" : undefined,
            "aria-invalid": invalid ? "true" : undefined,
            "aria-describedby": describedBy,
            disabled: options.disabled === true ? "true" : undefined,
            spellcheck: "false"
          })
          .on("input", ({ value }) => options.onInput(value)),
        options.onClear === undefined || options.value === ""
          ? undefined
          : h.button
              .class("ds-input-action")
              .attr("type", "button")
              .attr("aria-label", `Clear ${options.label.toLowerCase()}`)
              .on("click", options.onClear())
              .children(Icon(h, { name: "close", size: 16 })),
        options.suffix === undefined ? undefined : resolveSlot(h, options.suffix)
      ),
    invalid
      ? (options.revealInvalid === true ? h.p.onMount(RevealError({})) : h.p).class("ds-error").attr("id", `${options.name}-error`).children(
          Icon(h, { name: "alertDiamond", size: 16 }),
          options.invalid
        )
      : options.hint === undefined
        ? undefined
        : h.p.class("ds-hint").attr("id", `${options.name}-hint`).children(options.hint)
  )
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
  return h.div.class("ds-field").children(
    h.label.class("ds-label").attr("for", options.name).children(options.label),
    h.div
      .class("ds-money-input")
      .attr("data-invalid", invalid ? "true" : undefined)
      .children(
        h.span.class("ds-adornment").children(
          h.span.class("ds-adornment-currency").children(options.currency)
        ),
        h.input
          .class("ds-input")
          .attrs({
            id: options.name,
            name: options.name,
            type: "text",
            value: options.value,
            inputmode: "decimal",
            "aria-invalid": invalid ? "true" : undefined,
            "aria-describedby": describedBy,
            autocomplete: "off",
            spellcheck: "false"
          })
          .on("input", ({ value }) => options.onInput(value))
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
        .class("ds-sr")
        .attrs({
          id: options.name,
          name: options.name,
          type: "file",
          accept: "image/jpeg,image/png,image/webp",
          multiple: options.multiple === true ? "true" : undefined,
          value: "",
          disabled: options.disabled === true ? "true" : undefined
        })
        .on("change", ({ files }) => options.onFiles(files)),
      h.span.class("ds-drop-icon").children(Icon(h, { name: "image", size: 20 })),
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
      suffix: h.button
        .class("ds-input-action")
        .attr("type", "button")
        .attr("aria-label", model.revealed ? "Hide key" : "Show key")
        .attr("data-tip", model.revealed ? "Hide" : "Show")
        .on("click", SecretFieldMessage.ToggledSecretReveal())
        .children(Icon(h, { name: model.revealed ? "eyeOff" : "eye", size: 16 }))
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
  const describedBy = options.hint === undefined ? undefined : `${options.name}-hint`
  const step = (direction: 1 | -1): M =>
    options.onInput(stepValue(options.value, direction, options.step, options.min, options.max))
  return h.div.class("ds-field").children(
    h.label.class("ds-label").attr("for", options.name).children(options.label),
    h.div.class("ds-control", "ds-number-group").children(
      h.input
        .class("ds-input")
        .attrs({
          id: options.name,
          name: options.name,
          type: "text",
          value: options.value,
          inputmode: "decimal",
          "aria-describedby": describedBy,
          autocomplete: "off"
        })
        .on("input", ({ value }) => options.onInput(value)),
      options.suffix === undefined || options.suffix === ""
        ? undefined
        : h.span.class("ds-adornment").children(options.suffix),
      h.div.class("ds-stepper").children(
        h.button
          .attr("type", "button")
          .attr("aria-label", `Increase ${options.label}`)
          .on("click", step(1))
          .children(Icon(h, { name: "arrowUp", size: 16 })),
        h.button
          .attr("type", "button")
          .attr("aria-label", `Decrease ${options.label}`)
          .on("click", step(-1))
          .children(Icon(h, { name: "arrowDown", size: 16 }))
      )
    ),
    options.hint === undefined
      ? undefined
      : h.p.class("ds-hint").attr("id", `${options.name}-hint`).children(options.hint)
  )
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
