import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { CheckboxControl } from "@zepay/ui/fluid/components/checkbox"
import type { CheckboxControlProps } from "@zepay/ui/fluid/components/checkbox"
import { Switch as FluidSwitch } from "@zepay/ui/fluid/components/switch"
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
    const id = h.props.name === "" ? "checkbox" : h.props.name
    const icon = h.props.icon === undefined ? undefined : iconNamed(h.props.icon)
    let control: CheckboxControlProps<CheckboxMessage> = {
      id,
      checked: h.props.checked,
      disabled: h.props.disabled,
      radius: "rounded",
      size: "default",
      element: h.button.class("ds-check-box"),
      onToggle: (checked) => CheckboxMessage.ToggledCheckbox({ checked })
    }
    if (h.props.name !== "") {
      control = { ...control, name: h.props.name }
    }
    return h.label.class("ds-check").children(
      CheckboxControl(h, control),
      h.span.class("ds-check-label").children(
        icon === undefined ? undefined : Icon(h, { name: icon, size: 16 }),
        h.span.id(`${id}-label`).children(h.props.label)
      )
    )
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
    FluidSwitch(h, {
      id: h.props.name === "" ? "switch" : h.props.name,
      label: h.props.label,
      checked: h.props.checked,
      name: h.props.name,
      radius: "rounded",
      size: "default",
      onToggle: (checked) => SwitchMessage.ToggledSwitch({ checked })
    })
})
