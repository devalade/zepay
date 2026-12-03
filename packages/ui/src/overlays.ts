import { Component, Mount, UiSchema } from "@effect/ui"
import type { AnyInput } from "./view.ts"
import { Html } from "@effect/ui/html"
import type { DialogDismissReason } from "@effect/ui-kit"
import { Button as FluidButton } from "@zepay/ui/fluid/components/button"
import { Dialog as FluidDialog } from "@zepay/ui/fluid/components/dialog"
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
        FluidButton(h, {
          element: h.button
            .key(item.value)
            .class("ds-tab")
            .attr("type", "button")
            .attr("role", "tab")
            .attr("aria-selected", item.value === options.value ? "true" : "false"),
          ...(item.count === undefined
            ? undefined
            : { label: `${item.label}, ${item.count}` }),
          children: [
            item.icon === undefined ? undefined : Icon(h, { name: item.icon, size: 16 }),
            item.label,
            item.count === undefined
              ? undefined
              : h.span.class("ds-tab-count").children(String(item.count))
          ],
          variant: "ghost",
          size: "compact",
          radius: "rounded",
          onPress: options.onPick(item.value)
        })
      )
    )
  return options.keepInView === true
    ? list.onMount(TabScrollIntoView({ value: options.value }))
    : list
}

export const Tabs = <M, V extends string, P extends AnyInput<M> = never>(
  h: Html.H<M>,
  options: {
    readonly label: string
    readonly value: V
    readonly items: ReadonlyArray<TabItem<V>>
    readonly onPick: (value: V) => M
    readonly panels?: P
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

const sheetPanel =
  "left-auto right-0 top-0 bottom-0 h-dvh max-h-none w-[min(28rem,100vw)] max-w-none translate-x-0 translate-y-0 rounded-none p-0"

/**
 * A panel that slides in from the right over the page, with a title bar, a
 * scrolling body and a footer that stays put. It is a dialog underneath, so
 * Escape, an outside press and focus behave the way the kit describes.
 */
export const Drawer = <M, B extends AnyInput<M> = never, F extends AnyInput<M> = never>(
  h: Html.H<M>,
  options: DrawerOptions<M, B, F>
) =>
  FluidDialog(h, {
    ...(options.key === undefined ? undefined : { key: options.key }),
    open: options.open,
    title: options.title,
    ...(options.subtitle === undefined ? undefined : { description: options.subtitle }),
    hideTrigger: true,
    hideHeader: true,
    showCloseButton: false,
    width: "lg",
    size: "default",
    radius: "rounded",
    icons: "Phosphor",
    className: sheetPanel,
    onRequestOpen: options.onOpen(),
    onRequestClose: options.onClose("close-press"),
    content: (dialog) =>
      h.div.class("ds-sheet").children(
        h.header.class("ds-sheet-head").children(
          h.div.class("ds-sheet-copy").children(
            h.h2.class("ds-sheet-title").children(options.title),
            options.subtitle === undefined
              ? undefined
              : h.p.class("ds-sheet-subtitle").children(options.subtitle)
          ),
          dialog.close(
            FluidButton(h, {
              element: h.button
                .key("close")
                .class("ds-btn ds-btn-sm ds-btn-ghost ds-btn-icon")
                .attr("aria-label", "Close")
                .attr("data-tip", "Close"),
              children: Icon(h, { name: "close", size: 16 }),
              label: "Close",
              variant: "ghost",
              size: "icon-compact",
              radius: "rounded"
            })
          )
        ),
        h.div.class("ds-sheet-body").children(options.body),
        options.footer === undefined
          ? undefined
          : h.footer.class("ds-sheet-foot").children(options.footer)
      )
  })

export interface ConfirmDialogOptions<M> {
  readonly key?: string
  readonly title: string
  readonly body: string
  readonly confirm: string
  readonly cancel?: string
  readonly onCancel: M
  readonly onConfirm: M
  readonly onSettled: M
}

/**
 * Asks before something is lost. It is drawn over whatever opened it, so a
 * sheet can keep its own content behind the question.
 */
export const ConfirmDialog = <M>(h: Html.H<M>, options: ConfirmDialogOptions<M>) =>
  FluidDialog(h, {
    ...(options.key === undefined ? undefined : { key: options.key }),
    open: true,
    title: options.title,
    description: options.body,
    hideTrigger: true,
    showCloseButton: false,
    width: "sm",
    size: "default",
    radius: "rounded",
    icons: "Phosphor",
    onRequestOpen: options.onCancel,
    onRequestClose: options.onCancel,
    footer: () =>
      h.div.class("ds-dialog-actions").children(
        FluidButton(h, {
          element: h.button.key("cancel"),
          children: options.cancel ?? "Keep editing",
          variant: "ghost",
          size: "default",
          radius: "rounded",
          onPress: options.onCancel
        }),
        FluidButton(h, {
          element: h.button.key("confirm"),
          children: options.confirm,
          variant: "primary",
          size: "default",
          radius: "rounded",
          onPress: options.onConfirm
        })
      )
  })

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
    FluidDialog(h, {
      key: "dialog",
      open: model.open,
      title: h.props.title,
      description: h.props.body,
      size: "default",
      radius: "rounded",
      icons: "Phosphor",
      width: "sm",
      onRequestOpen: DialogMessage.RequestedOpenDialog(),
      onRequestClose: DialogMessage.RequestedCloseDialog(),
      triggerVariant: "destructive",
      trigger: (element) =>
        FluidButton(h, {
          element: element.key("trigger"),
          children: h.props.trigger,
          leadingIcon: Icon(h, { name: "trash", size: 16 }),
          variant: "destructive",
          size: "default",
          radius: "rounded"
        }),
      footer: () =>
        h.div.class("ds-dialog-actions").children(
          FluidButton(h, {
            element: h.button.key("cancel"),
            children: "Cancel",
            variant: "ghost",
            size: "default",
            radius: "rounded",
            onPress: DialogMessage.RequestedCloseDialog()
          }),
          FluidButton(h, {
            element: h.button.key("confirm"),
            children: h.props.confirm,
            variant: "primary",
            size: "default",
            radius: "rounded",
            onPress: DialogMessage.RequestedCloseDialog()
          })
        )
    })
})
