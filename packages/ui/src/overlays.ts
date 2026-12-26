import { Dialog as KitDialog } from "@effect/ui-kit"
import { Component, Mount, UiSchema } from "@effect/ui"
import type { View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import type { DialogDismissReason } from "@effect/ui-kit"
import { Effect, Schema, Stream } from "effect"
import { Icon } from "./Icon.ts"
import type { IconName } from "./Icon.ts"

export interface TabItem<V extends string> {
  readonly value: V
  readonly label: string
  readonly icon?: IconName
  readonly count?: number
}

// A narrow screen scrolls the strip, so the picked tab has to come back into
// view after a filter change or a deep link. Centering it keeps both
// neighbours visible, which `scrollIntoView` with `nearest` does not do when
// the tab is wider than the space left at the end of the strip.
export const TabScrollIntoView = Mount.make(
  "TabScrollIntoView",
  { args: { value: Schema.String } },
  (node: HTMLElement, _args, changes) =>
    Stream.runForEach(changes, () =>
      Effect.sync(() => {
        const selected = node.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
        if (selected === null) {
          return
        }
        const list = node.getBoundingClientRect()
        const tab = selected.getBoundingClientRect()
        const target = node.scrollLeft + (tab.left - list.left) - (list.width - tab.width) / 2
        node.scrollTo({ left: Math.max(0, target) })
      })
    ).pipe(Effect.as(Component.noop))
)

export const TabBar = <M, V extends string>(
  h: Html.H<M>,
  options: {
    readonly label: string
    readonly value: V
    readonly items: ReadonlyArray<TabItem<V>>
    readonly onPick: (value: V) => M
    readonly keepInView?: boolean
  }
) => {
  const list = h.div
    .class("ds-tabs-list", "ds-tabbar")
    .attr("role", "tablist")
    .attr("aria-label", options.label)
    .children(
      options.items.map((item) =>
        h.button
          .key(item.value)
          .class("ds-tab")
          .attr("type", "button")
          .attr("role", "tab")
          .attr("aria-selected", String(item.value === options.value))
          .attr("aria-label", item.count === undefined ? undefined : `${item.label}, ${item.count}`)
          .on("click", options.onPick(item.value))
          .children(
            item.icon === undefined ? undefined : Icon(h, { name: item.icon, size: 16 }),
            item.label,
            item.count === undefined
              ? undefined
              : h.span.class("ds-tab-count").children(String(item.count))
          )
      )
    )
  return options.keepInView === true
    ? list.onMount(TabScrollIntoView({ value: options.value }))
    : list
}

export const Tabs = <M, V extends string>(
  h: Html.H<M>,
  options: {
    readonly label: string
    readonly value: V
    readonly items: ReadonlyArray<TabItem<V>>
    readonly onPick: (value: V) => M
    readonly panels?: View.Input<M>
    readonly keepInView?: boolean
  }
) =>
  h.div.children(
    TabBar(h, {
      label: options.label,
      value: options.value,
      items: options.items,
      onPick: options.onPick,
      ...(options.keepInView === true ? { keepInView: true } : undefined)
    }),
    options.panels === undefined
      ? undefined
      : h.div.class("ds-tabpanel").attr("role", "tabpanel").children(options.panels)
  )

export interface DrawerOptions<M, B, F> {
  readonly key?: string
  readonly open: boolean
  readonly title: string
  readonly subtitle?: string | undefined
  /** Why the sheet is asked to close, so a form can confirm losing an edit. */
  readonly onClose: (reason: DialogDismissReason) => M
  readonly onOpen: () => M
  readonly onSettled: () => M
  readonly body: B
  readonly footer?: F
}

/**
 * A panel that slides in from the right over the page, with a title bar, a
 * scrolling body and a footer that stays put. It is a dialog underneath, so
 * Escape, an outside press and focus behave the way the kit describes.
 */
export const Drawer = <M, B extends View.Input<M>, F extends View.Input<M>>(
  h: Html.H<M>,
  options: DrawerOptions<M, B, F>
) => {
  const dialog = KitDialog(h, {
    ...(options.key === undefined ? undefined : { key: options.key }),
    props: { open: options.open },
    onEmit: {
      RequestedOpen: () => options.onOpen(),
      RequestedClose: ({ reason }) => options.onClose(reason),
      Settled: () => options.onSettled()
    },
    view: (dialog) =>
      h.div.children(
        dialog.portal(h.dialog)?.children(
          dialog.backdrop(h.div.class("ds-sheet-backdrop")),
          dialog.viewport(h.div.class("ds-sheet-viewport")).children(
            dialog.popup(h.div.class("ds-sheet")).children(
              h.header.class("ds-sheet-head").children(
                h.div.class("ds-sheet-copy").children(
                  dialog.title(h.h2.class("ds-sheet-title")).children(options.title),
                  options.subtitle === undefined
                    ? undefined
                    : dialog.description(h.p.class("ds-sheet-subtitle")).children(options.subtitle)
                ),
                dialog.close(h.button.class("ds-btn ds-btn-sm ds-btn-ghost ds-btn-icon").attr("aria-label", "Close").attr("data-tip", "Close")).children(
                  Icon(h, { name: "close", size: 16 })
                )
              ),
              h.div.class("ds-sheet-body").children(options.body),
              options.footer === undefined
                ? undefined
                : h.footer.class("ds-sheet-foot").children(options.footer)
            )
          )
        )
      )
  })

  return dialog
}

export interface ConfirmDialogOptions<M> {
  readonly key?: string
  readonly title: string
  readonly body: string
  readonly confirm: string
  readonly cancel?: string
  readonly danger?: boolean
  readonly onCancel: M
  readonly onConfirm: M
  readonly onSettled: M
}

/**
 * Asks before something is lost. It is drawn over whatever opened it, so a
 * sheet can keep its own content behind the question.
 */
export const ConfirmDialog = <M>(h: Html.H<M>, options: ConfirmDialogOptions<M>) => {
  const dialog = KitDialog(h, {
    ...(options.key === undefined ? undefined : { key: options.key }),
    props: { open: true },
    onEmit: {
      RequestedOpen: () => options.onCancel,
      RequestedClose: () => options.onCancel,
      Settled: () => options.onSettled
    },
    view: (dialog) =>
      h.div.children(
        dialog.portal(h.dialog)?.children(
          dialog.viewport(h.div.class("ds-dialog-backdrop")).children(
            dialog.popup(h.div.class("ds-dialog")).children(
              dialog.title(h.h2.class("ds-dialog-title")).children(options.title),
              dialog.description(h.p.class("ds-dialog-body")).children(options.body),
              h.div.class("ds-dialog-actions").children(
                dialog.close(h.button.class("ds-btn")).children(options.cancel ?? "Keep editing"),
                h.button
                  .class(options.danger === true ? "ds-btn ds-btn-danger" : "ds-btn ds-btn-primary")
                  .attr("type", "button")
                  .on("click", options.onConfirm)
                  .children(options.confirm)
              )
            )
          )
        )
      )
  })

  return dialog
}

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
