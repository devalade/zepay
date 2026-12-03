import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Badge } from "@zepay/ui/fluid/components/badge"
import { Button } from "@zepay/ui/fluid/components/button"
import { Schema } from "effect"
import { Icon } from "./Icon.ts"
import { SelectField, SelectItem } from "./selects.ts"

export const OrderedMultiSelectMessage = UiSchema.TaggedEnum({
  PickedAccount: { value: Schema.String },
  RemovedAccount: { value: Schema.String },
  MovedAccount: { value: Schema.String, direction: Schema.Literals(["up", "down"]) },
  SettledAccounts: {}
})

export type OrderedMultiSelectMessage = typeof OrderedMultiSelectMessage.Type

export const OrderedMultiSelectEvents = UiSchema.TaggedEnum({
  Added: { value: Schema.String },
  Removed: { value: Schema.String },
  Moved: { value: Schema.String, direction: Schema.Literals(["up", "down"]) }
})

export type OrderedMultiSelectEvents = typeof OrderedMultiSelectEvents.Type

export const OrderedMultiSelect = Html.component({
  name: "OrderedMultiSelect",
  props: Schema.Struct({
    label: Schema.String,
    hint: Schema.String,
    empty: Schema.String,
    placeholder: Schema.String,
    options: Schema.Array(SelectItem),
    selected: Schema.Array(Schema.String)
  }),
  model: Schema.Struct({ pick: Schema.String }),
  message: OrderedMultiSelectMessage,
  events: OrderedMultiSelectEvents
}).make({
  init: () => ({ pick: "" }),
  update: ($, message) =>
    OrderedMultiSelectMessage.match(message, {
      PickedAccount: ({ value }) =>
        $.set({ pick: "" }).emit(OrderedMultiSelectEvents.Added({ value })),
      RemovedAccount: ({ value }) => $.emit(OrderedMultiSelectEvents.Removed({ value })),
      MovedAccount: ({ value, direction }) => $.emit(OrderedMultiSelectEvents.Moved({ value, direction })),
      SettledAccounts: () => $.model
    }),
  view: (h, model) => {
    const available = h.props.options.filter((option) => !h.props.selected.includes(option.value))
    const labelOf = (value: string): string =>
      h.props.options.find((option) => option.value === value)?.label ?? value
    return h.div.class("ds-field").children(
      h.span.class("ds-label").children(h.props.label),
      h.props.selected.length === 0
        ? h.p.class("ds-multi-empty").children(h.props.empty)
        : h.ol.class("ds-multi-list").children(
            h.props.selected.map((value, index) =>
              h.li.key(value).class("ds-multi-item").children(
                Badge(h, {
                  children: [String(index + 1)],
                  color: "accent",
                  variant: "ghost",
                  size: "default",
                  radius: "rounded"
                }),
                h.span.class("ds-multi-name").children(labelOf(value)),
                h.div.class("ds-multi-actions").children(
                  Button(h, {
                    children: Icon(h, { name: "arrowUp", size: 16 }),
                    label: `Move ${labelOf(value)} up`,
                    variant: "ghost",
                    size: "icon-compact",
                    radius: "rounded",
                    disabled: index === 0,
                    onPress: OrderedMultiSelectMessage.MovedAccount({ value, direction: "up" })
                  }),
                  Button(h, {
                    children: Icon(h, { name: "arrowDown", size: 16 }),
                    label: `Move ${labelOf(value)} down`,
                    variant: "ghost",
                    size: "icon-compact",
                    radius: "rounded",
                    disabled: index === h.props.selected.length - 1,
                    onPress: OrderedMultiSelectMessage.MovedAccount({ value, direction: "down" })
                  }),
                  Button(h, {
                    children: Icon(h, { name: "close", size: 16 }),
                    label: `Remove ${labelOf(value)}`,
                    variant: "ghost",
                    size: "icon-compact",
                    radius: "rounded",
                    onPress: OrderedMultiSelectMessage.RemovedAccount({ value })
                  })
                )
              )
            )
          ),
      available.length === 0
        ? undefined
        : SelectField(h, {
            key: "account-picker",
            props: {
              name: "account-picker",
              label: "Add an account",
              value: model.pick,
              placeholder: h.props.placeholder,
              hint: "",
              invalid: "",
              compact: true,
              disabled: false,
              hideLabel: true,
              items: available
            },
            onEmit: ({ value }) => OrderedMultiSelectMessage.PickedAccount({ value })
          }),
      h.props.hint === ""
        ? undefined
        : h.span.class("ds-hint").children(h.props.hint),
      h.props.selected.length === 0
        ? undefined
        : h.span.class("ds-inline-meta").children(
            Icon(h, { name: "info", size: 16 }),
            "Payments try these accounts in order."
          )
    )
  }
})
