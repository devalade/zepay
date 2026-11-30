import { Checkbox as KitCheckbox, Switch as KitSwitch } from "@effect/ui-kit"
import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { Icon, iconNamed } from "./Icon.ts"

export const CheckboxMessage = UiSchema.TaggedEnum({ ToggledCheckbox: { checked: Schema.Boolean } })

export type CheckboxMessage = typeof CheckboxMessage.Type

export const CheckboxEvents = UiSchema.TaggedEnum({ Toggled: { checked: Schema.Boolean } })

export type CheckboxEvents = typeof CheckboxEvents.Type

export const Checkbox = Html.component({
  name: "Checkbox",
  props: Schema.Struct({
    label: Schema.String,
    checked: Schema.Boolean,
    name: Schema.String,
    disabled: Schema.Boolean,
    /** An icon name shown before the label; unknown names show nothing. */
    icon: Schema.optionalKey(Schema.String)
  }),
  model: Schema.Struct({}),
  message: CheckboxMessage,
  events: CheckboxEvents
}).make({
  init: () => ({}),
  update: ($, message) =>
    CheckboxMessage.match(message, {
      ToggledCheckbox: ({ checked }) => $.emit(CheckboxEvents.Toggled({ checked }))
    }),
  view: (h) => {
    const icon = h.props.icon === undefined ? undefined : iconNamed(h.props.icon)
    return KitCheckbox(h, {
      props: {
        checked: h.props.checked,
        name: h.props.name === "" ? undefined : h.props.name,
        disabled: h.props.disabled
      },
      onEmit: {
        Toggled: ({ checked }) => CheckboxMessage.ToggledCheckbox({ checked })
      },
      view: (checkbox) =>
        h.label.class("ds-check").children(
          checkbox.root(h.button.class("ds-check-box")).children(
            checkbox.indicator(h.span).children(Icon(h, { name: "check", size: 16 }))
          ),
          h.span.class("ds-check-label").children(
            icon === undefined ? undefined : Icon(h, { name: icon, size: 16 }),
            h.span.children(h.props.label)
          )
        )
    })
  }
})

export const SwitchMessage = UiSchema.TaggedEnum({ ToggledSwitch: { checked: Schema.Boolean } })

export type SwitchMessage = typeof SwitchMessage.Type

export const SwitchEvents = UiSchema.TaggedEnum({ Toggled: { checked: Schema.Boolean } })

export type SwitchEvents = typeof SwitchEvents.Type

export const Switch = Html.component({
  name: "Switch",
  props: Schema.Struct({ label: Schema.String, checked: Schema.Boolean, name: Schema.String }),
  model: Schema.Struct({}),
  message: SwitchMessage,
  events: SwitchEvents
}).make({
  init: () => ({}),
  update: ($, message) =>
    SwitchMessage.match(message, {
      ToggledSwitch: ({ checked }) => $.emit(SwitchEvents.Toggled({ checked }))
    }),
  view: (h) =>
    KitSwitch(h, {
      props: { checked: h.props.checked, name: h.props.name },
      onToggle: ({ checked }) => SwitchMessage.ToggledSwitch({ checked }),
      view: (parts) =>
        h.label.class("ds-setting").children(
          parts.root(h.button.class("ds-switch")).children(parts.thumb(h.span.class("ds-switch-thumb"))),
          h.span.children(h.props.label)
        )
    })
})
