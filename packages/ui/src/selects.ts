import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Button } from "@zepay/ui/fluid/components/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel
} from "@zepay/ui/fluid/components/field"
import { Input } from "@zepay/ui/fluid/components/input"
import type { InputProps } from "@zepay/ui/fluid/components/input"
import { Select as FluidSelect } from "@zepay/ui/fluid/components/select"
import type { FluidSelectProps, SelectOptions } from "@zepay/ui/fluid/components/select"
import { Schema } from "effect"
import { BrandMark } from "./brand.ts"
import { CountryFlag, CurrencyFlag } from "./flags.ts"
import { Icon } from "./Icon.ts"

export const SelectItem = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  /** A provider or network brand id, drawn before the label. */
  logo: Schema.optionalKey(Schema.String),
  /** A two-letter country code, drawn as its flag before the label. */
  country: Schema.optionalKey(Schema.String),
  /** A currency code, drawn as its country's flag before the label. */
  currency: Schema.optionalKey(Schema.String)
})
export type SelectItem = typeof SelectItem.Type

const markOf = <M>(h: Html.H<M>, item: SelectItem | undefined) => {
  if (item === undefined) {
    return undefined
  }
  if (item.logo !== undefined) {
    return BrandMark(h, { brand: item.logo, name: item.label, size: 16 })
  }
  if (item.country !== undefined) {
    return CountryFlag(h, { country: item.country })
  }
  return item.currency === undefined ? undefined : CurrencyFlag(h, { currency: item.currency })
}

export const SelectFieldMessage = UiSchema.TaggedEnum({
  RequestedOpenSelect: {},
  RequestedCloseSelect: {},
  PickedSelectChoice: { value: Schema.String },
  SettledSelect: {}
})

export type SelectFieldMessage = typeof SelectFieldMessage.Type

export const SelectFieldEvents = UiSchema.TaggedEnum({ Picked: { value: Schema.String } })

export type SelectFieldEvents = typeof SelectFieldEvents.Type

export const SelectField = Html.component({
  name: "SelectField",
  props: Schema.Struct({
    name: Schema.String,
    label: Schema.String,
    value: Schema.String,
    placeholder: Schema.String,
    hint: Schema.String,
    invalid: Schema.String,
    compact: Schema.Boolean,
    disabled: Schema.Boolean,
    hideLabel: Schema.Boolean,
    items: Schema.Array(SelectItem)
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: SelectFieldMessage,
  events: SelectFieldEvents
}).make({
  init: () => ({ open: false }),
  update: ($, message) =>
    SelectFieldMessage.match(message, {
      RequestedOpenSelect: () => $.evolve({ open: true }),
      RequestedCloseSelect: () => $.evolve({ open: false }),
      PickedSelectChoice: ({ value }) =>
        $.evolve({ open: false }).emit(SelectFieldEvents.Picked({ value })),
      SettledSelect: () => $.model
    }),
  view: (h) => {
    const invalid = h.props.invalid !== ""
    const selected = h.props.items.find((item) => item.value === h.props.value)
    const mark = markOf(h, selected)
    let selectProps: FluidSelectProps = {
      id: h.props.name,
      name: h.props.name,
      label: h.props.label,
      value: h.props.value,
      placeholder: h.props.placeholder,
      items: h.props.items.map((item) => ({ value: item.value, label: item.label })),
      disabled: h.props.disabled,
      variant: "bordered",
      size: h.props.compact ? "compact" : "default",
      radius: "rounded",
      placement: "bottom-start"
    }
    if (invalid) {
      selectProps = { ...selectProps, error: h.props.invalid }
    }
    let options: SelectOptions<SelectFieldMessage> = {
      key: h.props.name,
      props: selectProps,
      itemIcon: (item) => markOf(h, h.props.items.find((entry) => entry.value === item.value)),
      onPick: (value) => SelectFieldMessage.PickedSelectChoice({ value }),
      onOpenChange: (open) =>
        open ? SelectFieldMessage.RequestedOpenSelect() : SelectFieldMessage.RequestedCloseSelect()
    }
    if (mark !== undefined) {
      options = { ...options, icon: mark }
    }
    if (h.props.value === "") {
      options = { ...options, valueContent: h.props.placeholder }
    }
    return Field(h, {
      invalid,
      size: "default",
      radius: "rounded",
      children: [
        FieldLabel(h, {
          htmlFor: h.props.name,
          size: "default",
          radius: "rounded",
          children: [h.props.hideLabel ? h.span.class("ds-sr").children(h.props.label) : h.props.label]
        }),
        FluidSelect(h, options),
        invalid
          ? FieldError(h, {
              id: `${h.props.name}-error`,
              errors: [{ message: h.props.invalid }],
              icons: "Phosphor",
              size: "default",
              radius: "rounded"
            })
          : h.props.hint === ""
            ? undefined
            : FieldDescription(h, {
                id: `${h.props.name}-hint`,
                size: "default",
                radius: "rounded",
                children: [h.props.hint]
              })
      ]
    })
  }
})

export const ComboboxFieldMessage = UiSchema.TaggedEnum({
  RequestedOpenCombobox: {},
  RequestedCloseCombobox: {},
  PickedComboboxChoice: { value: Schema.String },
  RequestedInputValueCombobox: { text: Schema.String },
  HighlightedCombobox: {},
  SettledCombobox: {}
})

export type ComboboxFieldMessage = typeof ComboboxFieldMessage.Type

export const ComboboxFieldEvents = UiSchema.TaggedEnum({ Picked: { value: Schema.String } })

export type ComboboxFieldEvents = typeof ComboboxFieldEvents.Type

const stripMarks = (value: string) => value.normalize("NFD").replaceAll(/[\u0300-\u036f]/gu, "").toLocaleLowerCase()

export const ComboboxField = Html.component({
  name: "ComboboxField",
  props: Schema.Struct({
    name: Schema.String,
    label: Schema.String,
    value: Schema.String,
    placeholder: Schema.String,
    hint: Schema.String,
    items: Schema.Array(SelectItem)
  }),
  model: Schema.Struct({ open: Schema.Boolean, text: Schema.String }),
  message: ComboboxFieldMessage,
  events: ComboboxFieldEvents
}).make({
  init: ({ props }) => ({
    open: false,
    text: props.items.find((item) => item.value === props.value)?.label ?? ""
  }),
  update: ($, message) =>
    ComboboxFieldMessage.match(message, {
      RequestedOpenCombobox: () => $.evolve({ open: true }),
      RequestedCloseCombobox: () => $.evolve({ open: false }),
      PickedComboboxChoice: ({ value }) =>
        $.set({
          open: false,
          text: $.props.items.find((item) => item.value === value)?.label ?? ""
        }).emit(ComboboxFieldEvents.Picked({ value })),
      RequestedInputValueCombobox: ({ text }) => $.evolve({ open: true, text }),
      HighlightedCombobox: () => $.model,
      SettledCombobox: () => $.model
    }),
  view: (h, model) => {
    const query = stripMarks(model.text)
    const matches = h.props.items.filter((item) => stripMarks(item.label).includes(query))
    let inputProps: InputProps<ComboboxFieldMessage> = {
      id: h.props.name,
      name: h.props.name,
      value: model.text,
      placeholder: h.props.placeholder,
      autoComplete: "off",
      icons: "Phosphor",
      size: "default",
      radius: "rounded",
      onInput: (text) => ComboboxFieldMessage.RequestedInputValueCombobox({ text })
    }
    if (h.props.hint !== "") {
      inputProps = { ...inputProps, describedBy: `${h.props.name}-hint` }
    }
    return Field(h, {
      size: "default",
      radius: "rounded",
      children: [
        FieldLabel(h, {
          htmlFor: h.props.name,
          size: "default",
          radius: "rounded",
          children: [h.props.label]
        }),
        h.div.class("ds-control", "ds-combobox").children(
          Icon(h, { name: "search", size: 16 }),
          Input(h, inputProps)
            .attr("role", "combobox")
            .attr("aria-expanded", model.open ? "true" : "false")
            .attr("aria-controls", `${h.props.name}-listbox`)
            .attr("spellcheck", "false")
            .on("keydown", ({ key }: { readonly key: string }) => {
              if (key === "Escape") {
                return ComboboxFieldMessage.RequestedCloseCombobox()
              }
              return key === "ArrowDown" || key === "ArrowUp"
                ? ComboboxFieldMessage.HighlightedCombobox()
                : undefined
            }),
          model.text === ""
            ? undefined
            : Button(h, {
                children: Icon(h, { name: "close", size: 16 }),
                label: "Clear",
                variant: "ghost",
                size: "icon-compact",
                radius: "rounded",
                onPress: ComboboxFieldMessage.RequestedInputValueCombobox({ text: "" })
              }),
          Button(h, {
            children: Icon(h, { name: "chevronDown", size: 16 }),
            label: model.open ? "Hide options" : "Show options",
            variant: "ghost",
            size: "icon-compact",
            radius: "rounded",
            onPress: model.open
              ? ComboboxFieldMessage.RequestedCloseCombobox()
              : ComboboxFieldMessage.RequestedOpenCombobox()
          })
        ),
        model.open
          ? h.div.class("ds-popover").children(
              h.div
                .id(`${h.props.name}-listbox`)
                .class("ds-popup")
                .attr("role", "listbox")
                .attr("aria-label", h.props.label)
                .children(
                  matches.length === 0
                    ? h.div.class("ds-empty-options").children("No match")
                    : matches.map((item) =>
                        h.div.key(item.value).children(
                          Button(h, {
                            children: [
                              h.span.class("ds-option-text").children(item.label),
                              item.value === h.props.value ? Icon(h, { name: "check", size: 16 }) : undefined
                            ],
                            label: item.label,
                            variant: "ghost",
                            size: "default",
                            radius: "rounded",
                            onPress: ComboboxFieldMessage.PickedComboboxChoice({ value: item.value })
                          })
                        )
                      )
                )
            )
          : undefined,
        h.props.hint === ""
          ? undefined
          : FieldDescription(h, {
              id: `${h.props.name}-hint`,
              size: "default",
              radius: "rounded",
              children: [h.props.hint]
            })
      ]
    })
  }
})
