import { Dialog as KitDialog } from "@effect/ui-kit"
import { UiSchema } from "@effect/ui"
import type { View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { Icon } from "./Icon.ts"

export interface TabItem<V extends string> {
  readonly value: V
  readonly label: string
  readonly icon?: "activity" | "receipt"
}

export const Tabs = <M, V extends string>(
  h: Html.H<M>,
  options: {
    readonly label: string
    readonly value: V
    readonly items: ReadonlyArray<TabItem<V>>
    readonly onPick: (value: V) => M
    readonly panels?: View.Input<M>
  }
) =>
  h.div.children(
    h.div.class("ds-tabs-list").attr("role", "tablist").attr("aria-label", options.label).children(
      options.items.map((item) =>
        h.button
          .key(item.value)
          .class("ds-tab")
          .attr("type", "button")
          .attr("role", "tab")
          .attr("aria-selected", String(item.value === options.value))
          .on("click", options.onPick(item.value))
          .children(
            item.icon === undefined ? undefined : Icon(h, { name: item.icon, size: 16 }),
            item.label
          )
      )
    ),
    options.panels === undefined
      ? undefined
      : h.div.class("ds-tabpanel").attr("role", "tabpanel").children(options.panels)
  )

export const DialogMessage = UiSchema.TaggedEnum({
  RequestedOpenDialog: {},
  RequestedCloseDialog: {},
  SettledDialog: {}
})

export type DialogMessage = typeof DialogMessage.Type

export const DialogEvents = UiSchema.TaggedEnum({
  Dismissed: {},
  Confirmed: {}
})

export type DialogEvents = typeof DialogEvents.Type

export const Dialog = Html.component({
  name: "Dialog",
  props: Schema.Struct({
    title: Schema.String,
    body: Schema.String,
    trigger: Schema.String,
    confirm: Schema.String
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: DialogMessage,
  events: DialogEvents
}).make({
  init: () => ({ open: false }),
  update: ($, message) =>
    DialogMessage.match(message, {
      RequestedOpenDialog: () => $.evolve({ open: true }),
      RequestedCloseDialog: () => $.evolve({ open: false }).emit(DialogEvents.Dismissed()),
      SettledDialog: () => $.model
    }),
  view: (h, model) =>
    KitDialog(h, {
      props: { open: model.open },
      onEmit: {
        RequestedOpen: () => DialogMessage.RequestedOpenDialog(),
        RequestedClose: () => DialogMessage.RequestedCloseDialog(),
        Settled: () => DialogMessage.SettledDialog()
      },
      view: (dialog) =>
        h.div.children(
          dialog
            .trigger(h.button.class("ds-btn ds-btn-danger"))
            .children(Icon(h, { name: "trash", size: 16 }), h.props.trigger),
          dialog.portal(h.dialog)?.children(
            dialog.viewport(h.div.class("ds-dialog-backdrop")).children(
              dialog.popup(h.div.class("ds-dialog", "ds-dialog-open")).children(
                dialog.title(h.h2.class("ds-dialog-title")).children(h.props.title),
                h.p.class("ds-dialog-body").children(h.props.body),
                h.div.class("ds-dialog-actions").children(
                  dialog.close(h.button.class("ds-btn")).children("Cancel"),
                  h.button
                    .class("ds-btn ds-btn-primary")
                    .attr("type", "button")
                    .on("click", DialogMessage.RequestedCloseDialog())
                    .children(h.props.confirm)
                ),
                dialog.close(h.button.class("ds-dialog-close")).attr("aria-label", "Close").children(
                  Icon(h, { name: "close", size: 16 })
                )
              )
            )
          )
        )
    })
})
