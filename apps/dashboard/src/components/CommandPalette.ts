import { Component, Mount, Subscription, UiSchema } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Combobox } from "@effect/ui-kit"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import type {
  ConnectorAccount,
  ConnectorAccountPage as ConnectorAccountPageSchema,
  ErrorTaxonomyResponse,
  PaymentEventPage,
  PaymentPage
} from "@zepay/api-spec"
import type { PaymentEvent, PaymentIntent } from "@zepay/domain"
import { Icon, Skeleton, splitId } from "@zepay/ui"
import type { IconName } from "@zepay/ui"
import { ListConnectors } from "#queries/connectors"
import { GetTaxonomy } from "#queries/errors"
import { ListEvents, ListPayments } from "#queries/payments"
import { formatAmount } from "#domain/money"
import { paymentStatusOf } from "#domain/status"
import { refundTone } from "#domain/tone"
import { AppRoute, navItems } from "../routes.ts"

export const PaletteTone = Schema.Literals(["ok", "warn", "danger", "neutral", "accent"])

export type PaletteTone = typeof PaletteTone.Type

export const PaletteKind = Schema.Literals(["payment", "refund", "provider", "page", "error", "event"])

export type PaletteKind = typeof PaletteKind.Type

export const PaletteItem = Schema.Struct({
  route: AppRoute,
  id: Schema.String,
  kind: PaletteKind,
  title: Schema.String,
  meta: Schema.String,
  tone: PaletteTone
})

export type PaletteItem = typeof PaletteItem.Type

export const PaletteEvents = UiSchema.TaggedEnum({
  PickedItem: { item: PaletteItem },
  RequestedClose: {}
})

export type PaletteEvents = typeof PaletteEvents.Type

const GroupKey = Schema.Literals(["recent", "payments", "refunds", "providers", "pages", "errors"])

type GroupKey = typeof GroupKey.Type

const groupOrder: ReadonlyArray<GroupKey> = ["recent", "payments", "refunds", "providers", "pages", "errors"]

const groupTitle: Record<GroupKey, string> = {
  recent: "Recent",
  payments: "Payments",
  refunds: "Refunds",
  providers: "Providers",
  pages: "Pages",
  errors: "Error codes"
}

const PaletteMessage = UiSchema.TaggedEnum({
  RequestedClosePalette: {},
  IgnoredPaletteEvent: {},
  UpdatedPaletteQuery: { value: Schema.String },
  SettledPaletteQuery: { text: Schema.String },
  PressedPaletteTab: { shift: Schema.Boolean },
  PickedPaletteChoice: { value: Schema.String }
})

type ConnectorAccountPageBody = typeof ConnectorAccountPageSchema.Type

interface QuerySet {
  readonly payments: AsyncResult.AsyncResult<PaymentPage, unknown>
  readonly events: AsyncResult.AsyncResult<PaymentEventPage, unknown>
  readonly connectors: AsyncResult.AsyncResult<ConnectorAccountPageBody, unknown>
  readonly taxonomy: AsyncResult.AsyncResult<ErrorTaxonomyResponse, unknown>
}

interface Sources {
  readonly payments: ReadonlyArray<PaymentIntent>
  readonly events: ReadonlyArray<PaymentEvent>
  readonly providers: ReadonlyArray<ConnectorAccount>
  readonly errors: ErrorTaxonomyResponse["errors"]
}

interface Entry {
  readonly value: string
  readonly group: GroupKey
  readonly route: AppRoute
  readonly id: string
  readonly kind: PaletteKind
  readonly title: string
  readonly meta: string
  readonly tone: PaletteTone
  readonly icon: IconName
}

const sourcesOf = (queries: QuerySet): Sources => ({
  payments: AsyncResult.isSuccess(queries.payments) ? queries.payments.value.data : [],
  events: AsyncResult.isSuccess(queries.events) ? queries.events.value.data : [],
  providers: AsyncResult.isSuccess(queries.connectors) ? queries.connectors.value.data : [],
  errors: AsyncResult.isSuccess(queries.taxonomy) ? queries.taxonomy.value.errors : []
})

const pendingResult = (result: AsyncResult.AsyncResult<unknown, unknown>): boolean =>
  AsyncResult.isInitial(result) || AsyncResult.isWaiting(result)

const pendingOf = (queries: QuerySet): boolean =>
  pendingResult(queries.payments) ||
  pendingResult(queries.events) ||
  pendingResult(queries.connectors) ||
  pendingResult(queries.taxonomy)

const connectorLabel = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1)

const needleOf = (query: string): string => query.trim().toLowerCase()

const ranked = (needle: string) => (entry: Entry): number => {
  const id = entry.id.toLowerCase()
  return id === needle ? 0 : id.startsWith(needle) ? 1 : 2
}

const sorted = (entries: ReadonlyArray<Entry>, needle: string): ReadonlyArray<Entry> =>
  entries.slice().sort((left, right) => ranked(needle)(left) - ranked(needle)(right))

const paymentEntries = (sources: Sources, needle: string): ReadonlyArray<Entry> =>
  sorted(
    sources.payments.map((payment) => ({
      value: `payment:${payment.id}`,
      group: "payments" as const,
      route: AppRoute.Payment({ params: { id: payment.id } }),
      id: payment.id,
      kind: "payment" as const,
      title: payment.description ?? "Payment",
      meta: `${payment.amount.currency} ${formatAmount(payment.amount.amount, payment.amount.currency)}`,
      tone: paymentStatusOf(payment).tone,
      icon: "payments" as const
    })),
    needle
  ).slice(0, 5)

const refundEntries = (sources: Sources, needle: string): ReadonlyArray<Entry> => {
  const refunds = sources.events.flatMap((event) => (event._tag === "refund_recorded" ? [event.refund] : []))
  return sorted(
    refunds
      .filter((refund) => `${refund.id} ${refund.reason ?? ""}`.toLowerCase().includes(needle))
      .map((refund) => ({
        value: `refund:${refund.id}`,
        group: "refunds" as const,
        route: AppRoute.Refund({ params: { id: refund.id } }),
        id: refund.id,
        kind: "refund" as const,
        title: refund.reason ?? "Refund",
        meta: `${refund.amount.currency} ${formatAmount(refund.amount.amount, refund.amount.currency)}`,
        tone: refundTone[refund.state],
        icon: "refunds" as const
      })),
    needle
  ).slice(0, 5)
}

const eventEntry = (sources: Sources, needle: string): ReadonlyArray<Entry> => {
  if (!needle.startsWith("evt_")) {
    return []
  }
  const event = sources.events.find((candidate) => candidate.eventId.toLowerCase() === needle)
  return event === undefined
    ? []
    : [
        {
          value: `event:${event.eventId}`,
          group: "payments" as const,
          route: AppRoute.Payment({ params: { id: event.intentId } }),
          id: event.intentId,
          kind: "event" as const,
          title: `Payment for ${event._tag.replaceAll("_", " ")}`,
          meta: "",
          tone: "accent" as const,
          icon: "activity" as const
        }
      ]
}

const providerEntries = (sources: Sources, needle: string): ReadonlyArray<Entry> =>
  sorted(
    sources.providers
      .filter((account) =>
        `${account.label ?? ""} ${account.connector} ${account.id}`.toLowerCase().includes(needle)
      )
      .map((account) => ({
        value: `provider:${account.id}`,
        group: "providers" as const,
        route: AppRoute.Connectors(),
        id: account.id,
        kind: "provider" as const,
        title: account.label ?? connectorLabel(account.connector),
        meta: connectorLabel(account.connector),
        tone: account.status === "enabled" ? ("ok" as const) : ("neutral" as const),
        icon: "providers" as const
      })),
    needle
  ).slice(0, 5)

const pageEntries = (needle: string): ReadonlyArray<Entry> => {
  const matches = navItems.filter((item) => needle === "" || item.label.toLowerCase().includes(needle))
  return (needle === "" ? matches : matches.slice(0, 5)).map((item) => ({
    value: `page:${item.href}`,
    group: "pages" as const,
    route: item.route,
    id: "",
    kind: "page" as const,
    title: item.label,
    meta: "",
    tone: "neutral" as const,
    icon: item.icon
  }))
}

const errorEntries = (sources: Sources, needle: string): ReadonlyArray<Entry> =>
  needle === ""
    ? []
    : sources.errors
        .filter(
          (entry) =>
            entry.code.toLowerCase().includes(needle) || entry.tag.toLowerCase().includes(needle)
        )
        .slice(0, 5)
        .map((entry) => ({
          value: `error:${entry.code}`,
          group: "errors" as const,
          route: AppRoute.Errors(),
          id: "",
          kind: "error" as const,
          title: entry.code,
          meta: entry.tag,
          tone: entry.kind === "connector" ? ("warn" as const) : ("neutral" as const),
          icon: "errors" as const
        }))

const recentIcon = (kind: PaletteKind): IconName => {
  switch (kind) {
    case "payment":
      return "payments"
    case "refund":
      return "refunds"
    case "provider":
      return "providers"
    case "error":
      return "errors"
    case "event":
      return "activity"
    case "page":
      return "search"
  }
}

const recentEntries = (recent: ReadonlyArray<PaletteItem>): ReadonlyArray<Entry> =>
  recent.slice(0, 5).map((item, index) => ({
    ...item,
    value: `recent:${index}:${item.kind}:${item.id}`,
    group: "recent" as const,
    icon: recentIcon(item.kind)
  }))

const entriesOf = (
  sources: Sources,
  recent: ReadonlyArray<PaletteItem>,
  needle: string
): ReadonlyArray<Entry> =>
  needle === ""
    ? [...recentEntries(recent), ...pageEntries("")]
    : [
        ...paymentEntries(sources, needle),
        ...eventEntry(sources, needle),
        ...refundEntries(sources, needle),
        ...providerEntries(sources, needle),
        ...pageEntries(needle),
        ...errorEntries(sources, needle)
      ]

const groupedOf = (
  entries: ReadonlyArray<Entry>
): ReadonlyArray<{ readonly key: GroupKey; readonly entries: ReadonlyArray<Entry> }> =>
  groupOrder.flatMap((key) => {
    const items = entries.filter((entry) => entry.group === key)
    return items.length === 0 ? [] : [{ key, entries: items }]
  })

const marked = <M>(h: Html.H<M>, text: string, needle: string) => {
  if (needle === "") {
    return text
  }
  const at = text.toLowerCase().indexOf(needle)
  if (at === -1) {
    return text
  }
  return [
    text.slice(0, at),
    h.mark.class("palette-mark").children(text.slice(at, at + needle.length)),
    text.slice(at + needle.length)
  ]
}

const FocusPaletteInput = Mount.make(
  "FocusPaletteInput",
  {},
  (node: HTMLElement) =>
    Effect.sync(() => {
      node.querySelector<HTMLInputElement>(".palette-input")?.focus()
    }).pipe(Effect.as(Component.noop))
)

const idChip = <M>(h: Html.H<M>, value: string) => {
  const { prefix, tail } = splitId(value)
  return h.span.class("palette-id").attr("title", value).children(
    prefix === "" ? undefined : h.span.class("ds-id-prefix").children(prefix),
    tail
  )
}

export const CommandPaletteNoDeps = Html.component({
  name: "CommandPalette",
  props: Schema.Struct({ recent: Schema.Array(PaletteItem) }),
  model: Schema.Struct({ query: Schema.String, settled: Schema.String, group: Schema.NullOr(GroupKey) }),
  message: PaletteMessage,
  events: PaletteEvents,
  queries: {
    payments: {
      query: ListPayments,
      args: ({ model }) => {
        const needle = needleOf(model.settled)
        return needle === "" ? undefined : { limit: 5, q: needle }
      },
      dropPrevious: true
    },
    events: {
      query: ListEvents,
      args: ({ model }) => {
        const needle = needleOf(model.settled)
        return needle === "" ? undefined : { limit: 50, q: needle }
      },
      dropPrevious: true
    },
    connectors: {
      query: ListConnectors,
      args: ({ model }) => (needleOf(model.settled) === "" ? undefined : {})
    },
    taxonomy: {
      query: GetTaxonomy,
      args: ({ model }) => (needleOf(model.settled) === "" ? undefined : {})
    }
  }
}).make({
  init: () => ({ query: "", settled: "", group: null }),
  update: ($, message) =>
    PaletteMessage.match(message, {
      RequestedClosePalette: () => $.emit(PaletteEvents.RequestedClose()),
      IgnoredPaletteEvent: () => $.model,
      UpdatedPaletteQuery: ({ value }) => $.evolve({ query: value, group: null }),
      SettledPaletteQuery: ({ text }) =>
        text === $.model.query ? $.evolve({ settled: text, group: null }) : $.model,
      PressedPaletteTab: ({ shift }) => {
        const entries = entriesOf(sourcesOf($.queries), $.props.recent, needleOf($.model.settled))
        const present = groupOrder.filter((key) => entries.some((entry) => entry.group === key))
        const slots: ReadonlyArray<GroupKey | null> = [null, ...present]
        const index = slots.indexOf($.model.group)
        const next = slots[(index + (shift ? -1 : 1) + slots.length) % slots.length]
        return $.evolve({ group: next ?? null })
      },
      PickedPaletteChoice: ({ value }) => {
        const entries = entriesOf(sourcesOf($.queries), $.props.recent, needleOf($.model.settled))
        const picked = entries.find((entry) => entry.value === value)
        return picked === undefined
          ? $.model
          : $.emit(
              PaletteEvents.PickedItem({
                item: {
                  route: picked.route,
                  id: picked.id,
                  kind: picked.kind,
                  title: picked.title,
                  meta: picked.meta,
                  tone: picked.tone
                }
              })
            )
      }
    }),
  subscriptions: ({ model }) => [
    model.query !== model.settled &&
      Subscription.make("settle", model.query, (query) =>
        Stream.fromEffect(
          Effect.sleep("150 millis").pipe(Effect.as(PaletteMessage.SettledPaletteQuery({ text: query })))
        )
      ),
    HtmlSubscription.onDocument("keydown", ({ key }) =>
      key === "Escape" ? PaletteMessage.RequestedClosePalette() : undefined
    )
  ],
  view: (h, model) => {
    const needle = needleOf(model.settled)
    const sources = sourcesOf(h.queries)
    const entries = entriesOf(sources, h.props.recent, needle)
    const groups = groupedOf(entries)
    const visible = model.group === null ? groups : groups.filter((group) => group.key === model.group)
    const shown = visible.flatMap((group) => group.entries)
    const waiting = needle !== "" && (model.query !== model.settled || pendingOf(h.queries))
    const items = shown.map((entry) => ({ value: entry.value, label: entry.title, group: entry.group }))

    return h.div.class("palette-overlay").onMount(FocusPaletteInput({})).children(
      h.button
        .class("palette-backdrop")
        .attr("type", "button")
        .attr("aria-label", "Close search")
        .on("click", PaletteMessage.RequestedClosePalette()),
      h.div
        .class("palette-popup")
        .attr("role", "dialog")
        .attr("aria-modal", "true")
        .attr("aria-label", "Search")
        .children(
          Combobox(h, {
            props: {
              open: false,
              inline: true,
              filter: "none",
              autoHighlight: true,
              inputValue: model.query,
              items
            },
            onEmit: {
              RequestedOpen: () => PaletteMessage.IgnoredPaletteEvent(),
              RequestedClose: () => PaletteMessage.IgnoredPaletteEvent(),
              Picked: ({ value }) =>
                typeof value === "string"
                  ? PaletteMessage.PickedPaletteChoice({ value })
                  : PaletteMessage.IgnoredPaletteEvent(),
              RequestedInputValue: ({ inputValue }) =>
                PaletteMessage.UpdatedPaletteQuery({ value: inputValue }),
              Highlighted: () => PaletteMessage.IgnoredPaletteEvent(),
              Settled: () => PaletteMessage.IgnoredPaletteEvent()
            },
            view: (combobox) =>
              h.div.class("palette-panel").children(
                h.div.class("palette-head").children(
                  h.div.class("palette-control").children(
                    Icon(h, { name: "search", size: 16 }),
                    combobox
                      .input(h.input.class("palette-input"))
                      .attr("placeholder", "Search or paste an id")
                      .attr("aria-label", "Search")
                      .attr("autocomplete", "off")
                      .attr("spellcheck", "false")
                      .on(
                        "keydown",
                        ({ key, shift }) => {
                          if (key === "Escape") {
                            return PaletteMessage.RequestedClosePalette()
                          }
                          return key === "Tab" ? PaletteMessage.PressedPaletteTab({ shift }) : undefined
                        },
                        { preventDefault: true }
                      ),
                    h.span.class("palette-key").children("esc")
                  ),
                  h.button
                    .class("ds-btn ds-btn-sm ds-btn-ghost ds-btn-icon")
                    .attr("type", "button")
                    .attr("aria-label", "Close search")
                    .on("click", PaletteMessage.RequestedClosePalette())
                    .children(Icon(h, { name: "close", size: 16 }))
                ),
                combobox.list(h.div.class("palette-results")).children(
                  waiting
                    ? Array.from({ length: 3 }, (_, index) =>
                        h.div.key(`waiting-${index}`).class("palette-row", "is-waiting").children(
                          Skeleton(h, { width: "16px", height: "16px" }),
                          h.span.class("palette-copy").children(
                            Skeleton(h, { width: `${140 + index * 30}px`, height: "10px" }),
                            Skeleton(h, { width: "100px", height: "9px" })
                          )
                        )
                      )
                    : [
                        ...visible.map((group) =>
                          h.div.key(group.key).class("palette-group").children(
                            combobox
                              .groupLabel({
                                element: h.div.class("palette-group-title"),
                                group: group.key
                              })
                              .children(groupTitle[group.key]),
                            combobox
                              .group({ element: h.div.class("palette-group-body"), group: group.key })
                              .children(
                                group.entries.map((entry) =>
                                  combobox
                                    .item({ element: h.div.class("palette-row"), value: entry.value })
                                    .children(
                                      entry.kind === "payment" || entry.kind === "refund"
                                        ? h.span.class("palette-dot", `is-${entry.tone}`)
                                        : h.span.class("palette-icon").children(
                                            Icon(h, { name: entry.icon, size: 16 })
                                          ),
                                      h.span.class("palette-copy").children(
                                        h.span.class("palette-title").children(
                                          marked(h, entry.title, needle)
                                        ),
                                        entry.id === ""
                                          ? entry.meta === ""
                                            ? undefined
                                            : h.span.class("palette-meta").children(
                                                marked(h, entry.meta, needle)
                                              )
                                          : h.span.class("palette-sub").children(
                                              idChip(h, entry.id),
                                              entry.kind === "error"
                                                ? h.span.class("palette-meta").children(
                                                    marked(h, entry.meta, needle)
                                                  )
                                                : undefined
                                            )
                                      ),
                                      entry.kind === "payment" ||
                                      entry.kind === "refund" ||
                                      entry.kind === "provider"
                                        ? h.span.class("palette-aside").children(entry.meta)
                                        : undefined
                                    )
                                )
                              )
                          )
                        ),
                        combobox
                          .empty(h.div.class("palette-empty").attr("role", "status"))
                          .children(`No results for “${model.settled.trim()}”`)
                      ]
                )
              )
          })
        )
    )
  }
})

export const CommandPalette = CommandPaletteNoDeps.pipe(
  Component.provide([ListPayments.layer, ListEvents.layer, ListConnectors.layer, GetTaxonomy.layer])
)
