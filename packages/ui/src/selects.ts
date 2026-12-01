import { Combobox, Field, Select } from "@effect/ui-kit"
import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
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
  view: (h, model) => {
    const invalid = h.props.invalid !== ""
    const describedBy = invalid ? `${h.props.name}-error` : h.props.hint === "" ? undefined : `${h.props.name}-hint`
    const selected = h.props.items.find((item) => item.value === h.props.value)
    const markOf = (item: SelectItem | undefined) => {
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
    return Select(h, {
      props: {
        open: model.open,
        value: h.props.value,
        items: h.props.items,
        name: h.props.name,
        disabled: h.props.disabled,
        side: "bottom",
        align: "start",
        sideOffset: 4,
        alignItemWithTrigger: false
      },
      onEmit: {
        RequestedOpen: () => SelectFieldMessage.RequestedOpenSelect(),
        RequestedClose: () => SelectFieldMessage.RequestedCloseSelect(),
        Picked: ({ value }) =>
          typeof value === "string" ? SelectFieldMessage.PickedSelectChoice({ value }) : SelectFieldMessage.SettledSelect(),
        Settled: () => SelectFieldMessage.SettledSelect()
      },
      view: (select) =>
        Field(h, {
          props: {
            invalid,
            described: false,
            filled: h.props.value !== "",
            disabled: h.props.disabled
          },
          view: (field) =>
            field.root(h.div.class("ds-field")).children(
              select.label(h.div.class(h.props.hideLabel ? "ds-sr" : "ds-label")).children(h.props.label),
              field.focusWithin(h.div).children(
                select
                  .trigger(field.member(h.button.class("ds-control", "ds-trigger")))
                  .attr("aria-describedby", describedBy)
                  .attr("data-compact", h.props.compact ? "true" : undefined)
                  .children(
                    markOf(selected),
                    select.value(h.span.class("ds-trigger-value").attr("data-placeholder", h.props.value === "" ? "true" : undefined)).children(
                      h.props.value === "" ? h.props.placeholder : undefined
                    ),
                    h.span.class("ds-trigger-icon").children(Icon(h, { name: "chevronDown", size: 16 }))
                  ),
                select.positioner(h.div.class("ds-popover")).children(
                  select.popup(h.div.class("ds-popup")).children(
                    h.props.items.map((item) =>
                      select.item({ element: h.div.class("ds-option"), value: item.value }).children(
                        markOf(item),
                        select.itemText(h.div.class("ds-option-text")).children(item.label),
                        select.itemIndicator({ element: h.span.class("ds-option-check"), value: item.value })?.children(
                          Icon(h, { name: "check", size: 16 })
                        )
                      )
                    )
                  )
                )
              ),
              invalid
                ? h.p.class("ds-error").attr("id", `${h.props.name}-error`).children(
                    Icon(h, { name: "alertDiamond", size: 16 }),
                    h.props.invalid
                  )
                : h.props.hint === ""
                  ? undefined
                  : h.p.class("ds-hint").attr("id", `${h.props.name}-hint`).children(h.props.hint)
            )
        })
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
  view: (h, model) =>
    Combobox(h, {
      props: {
        open: model.open,
        value: h.props.value === "" ? null : h.props.value,
        inputValue: model.text,
        items: h.props.items,
        name: h.props.name,
        side: "bottom",
        align: "start",
        sideOffset: 4
      },
      onEmit: {
        RequestedOpen: () => ComboboxFieldMessage.RequestedOpenCombobox(),
        RequestedClose: () => ComboboxFieldMessage.RequestedCloseCombobox(),
        Picked: ({ value }) =>
          typeof value === "string" ? ComboboxFieldMessage.PickedComboboxChoice({ value }) : ComboboxFieldMessage.SettledCombobox(),
        RequestedInputValue: ({ inputValue }) =>
          ComboboxFieldMessage.RequestedInputValueCombobox({ text: inputValue }),
        Highlighted: () => ComboboxFieldMessage.HighlightedCombobox(),
        Settled: () => ComboboxFieldMessage.SettledCombobox()
      },
      view: (combobox) =>
        Field(h, {
          props: { filled: model.text !== "" },
          view: (field) =>
            field.root(h.div.class("ds-field")).children(
              field.label(h.label.class("ds-label")).children(h.props.label),
              combobox.inputGroup(h.div.class("ds-control", "ds-combobox")).children(
                Icon(h, { name: "search", size: 16 }),
                combobox
                  .input(field.control(h.input))
                  .class("ds-input")
                  .attr("placeholder", h.props.placeholder)
                  .attr("autocomplete", "off")
                  .attr("spellcheck", "false"),
                combobox.clear({ element: h.button.class("ds-input-action") })?.attr("aria-label", "Clear")?.children(
                  Icon(h, { name: "close", size: 16 })
                ),
                combobox.trigger(h.button.class("ds-input-action")).attr("aria-label", "Show options").children(
                  Icon(h, { name: "chevronDown", size: 16 })
                )
              ),
              combobox.positioner(h.div.class("ds-popover")).children(
                combobox.popup(h.div.class("ds-popup")).children(
                  combobox.empty(h.div.class("ds-empty-options")).children("No match"),
                  combobox.list(h.div).children(
                    combobox.items.map((item) =>
                      combobox.item({ element: h.div.class("ds-option"), value: item.value }).children(
                        h.div.class("ds-option-text").children(item.label),
                        combobox.itemIndicator({ element: h.span.class("ds-option-check"), value: item.value })?.children(
                          Icon(h, { name: "check", size: 16 })
                        )
                      )
                    )
                  )
                )
              ),
              h.props.hint === ""
                ? undefined
                : h.p.class("ds-hint").children(h.props.hint)
            )
        })
    })
})
