import type { View } from "@effect/ui"
import type { AnyInput, Requirements } from "./view.ts"
import type { Html } from "@effect/ui/html"
import { Button as FluidButton } from "@zepay/ui/fluid/components/button"
import type { Size as FluidButtonSize, Variant as FluidButtonVariant } from "@zepay/ui/fluid/components/button"
import { Badge as FluidBadge } from "@zepay/ui/fluid/components/badge"
import type { Color as FluidBadgeColor } from "@zepay/ui/fluid/components/badge"
import {
  Card as FluidCard,
  CardAction as FluidCardAction,
  CardDescription as FluidCardDescription,
  CardHeader as FluidCardHeader,
  CardTitle as FluidCardTitle
} from "@zepay/ui/fluid/components/card"
import { Tooltip as FluidTooltip } from "@zepay/ui/fluid/components/tooltip"
import { DateTime } from "effect"
import { Icon } from "./Icon.ts"
import type { IconName } from "./Icon.ts"

export type Tone = "ok" | "warn" | "danger" | "neutral" | "accent"

export interface ButtonOptions {
  readonly label: string
  readonly icon?: IconName
  readonly variant?: "primary" | "secondary" | "soft" | "ghost" | "danger"
  readonly size?: "md" | "sm"
  readonly type?: "button" | "submit"
  readonly loading?: boolean
  readonly disabled?: boolean
  readonly block?: boolean
}

const buttonVariant: Record<NonNullable<ButtonOptions["variant"]>, FluidButtonVariant> = {
  primary: "primary",
  secondary: "tertiary",
  soft: "secondary",
  ghost: "ghost",
  danger: "destructive"
}

const buttonSize: Record<NonNullable<ButtonOptions["size"]>, FluidButtonSize> = {
  md: "default",
  sm: "compact"
}

export const Button = <M>(h: Html.H<M>, options: ButtonOptions) => {
  const element = FluidButton<M>(h, {
    children: [
      options.icon === undefined ? undefined : Icon(h, { name: options.icon, size: 16 }),
      options.label
    ],
    variant: buttonVariant[options.variant ?? "secondary"],
    size: buttonSize[options.size ?? "md"],
    radius: "rounded",
    type: options.type ?? "button",
    disabled: options.disabled === true,
    loading: options.loading === true
  })
  return options.block === true ? element.style({ width: "100%" }) : element
}

export interface IconButtonOptions {
  readonly icon: IconName
  readonly label: string
  readonly variant?: "primary" | "secondary" | "soft" | "ghost" | "danger"
  readonly disabled?: boolean
  readonly tooltip?: string
}

/**
 * A 28px square action with a 16px glyph. The aria-label carries the name for
 * a screen reader, and the tooltip shows that same name on hover and focus.
 */
export const IconButton = <M>(h: Html.H<M>, options: IconButtonOptions) =>
  FluidButton<M>(h, {
    children: Icon(h, { name: options.icon, size: 16 }),
    label: options.label,
    variant: buttonVariant[options.variant ?? "secondary"],
    size: "icon-compact",
    radius: "rounded",
    disabled: options.disabled === true
  }).attr("data-tip", options.tooltip ?? options.label)

const badgeColor: Record<Tone, FluidBadgeColor> = {
  ok: "green",
  warn: "amber",
  danger: "red",
  neutral: "gray",
  accent: "accent"
}

export const Badge = <M>(h: Html.H<M>, label: string, tone: Tone = "neutral") =>
  FluidBadge(h, {
    children: [label],
    color: badgeColor[tone],
    variant: tone === "neutral" ? "solid" : "dot",
    size: "default",
    radius: "rounded"
  })

export interface MethodIconOptions {
  readonly icon: IconName
  readonly tone: Tone
}

export const MethodIcon = <M>(h: Html.H<M>, options: MethodIconOptions) =>
  h.span
    .class("ds-method-icon", `ds-method-icon-${options.tone}`)
    .attr("data-tone", options.tone)
    .children(Icon(h, { name: options.icon, size: 16 }))

export interface SectionOptions<C, A> {
  readonly title: string
  readonly subtitle?: string | undefined
  readonly actions?: A
  readonly children: C
  readonly flush?: boolean
}

export const Section = <M, C extends AnyInput<M> = never, A extends AnyInput<M> = never>(
  h: Html.H<M>,
  options: SectionOptions<C, A>
): View.Content<M, Requirements<M, C> | Requirements<M, A>> =>
  FluidCard(h, {
    key: options.title,
    children: [],
    radius: "rounded",
    size: "default",
    icons: "Phosphor",
    border: "outlined"
  }).children(
    FluidCardHeader(h, []).children(
      h.div.class("ds-section-copy").children(
        FluidCardTitle(h, [options.title]),
        options.subtitle === undefined ? undefined : FluidCardDescription(h, [options.subtitle])
      ),
      options.actions === undefined
        ? undefined
        : FluidCardAction(h, []).children(
            h.div.class("ds-section-actions").children(options.actions)
          )
    ),
    options.flush === true
      ? h.div.class("ds-table-scroll").children(options.children)
      : h.div.class("ds-card-body").children(options.children)
  )

export interface PageHeadOptions<A, D> {
  readonly title: string
  readonly subtitle?: string | undefined
  readonly adornment?: D
  readonly actions?: A
}

export const PageHead = <M, A extends AnyInput<M>, D extends AnyInput<M> = never>(
  h: Html.H<M>,
  options: PageHeadOptions<A, D>
): View.Content<M, Requirements<M, A> | Requirements<M, D>> =>
  h.header.class("ds-page-head").children(
    h.div.class("ds-section-copy").children(
      h.h1.class("ds-page-title").children(options.title),
      options.adornment === undefined ? undefined : options.adornment,
      options.subtitle === undefined ? undefined : h.span.class("ds-page-subtitle").children(options.subtitle)
    ),
    options.actions === undefined ? undefined : h.div.class("ds-section-actions").children(options.actions)
  )

export interface EmptyStateOptions<A> {
  readonly title: string
  readonly hint: string
  readonly icon?: IconName
  readonly action?: A
}

export const EmptyState = <M, A extends AnyInput<M> = never>(h: Html.H<M>, options: EmptyStateOptions<A>) =>
  h.div.class("ds-empty").children(
    h.span.class("ds-empty-icon").children(Icon(h, { name: options.icon ?? "searchOff", size: 18 })),
    h.p.class("ds-empty-title").children(options.title),
    h.p.class("ds-empty-hint").children(options.hint),
    options.action === undefined ? undefined : h.div.class("ds-empty-action").children(options.action)
  )

export const Skeleton = <M>(h: Html.H<M>, options: { readonly width?: string; readonly height?: string }) =>
  h.span
    .class("ds-skeleton")
    .attr("aria-hidden", "true")
    .attr("data-slot", "skeleton")
    .style({
      width: options.width ?? "100%",
      height: options.height ?? "10px"
    })

export const Amount = <M>(
  h: Html.H<M>,
  options: { readonly code: string; readonly value: string; readonly className?: string }
) =>
  h.span.class("ds-amount", options.className).children(
    h.span.class("ds-amount-code").children(options.code),
    " ",
    options.value
  )

export interface IdValue {
  readonly value: string
  readonly href?: string
}

export interface IdParts {
  readonly prefix: string
  readonly tail: string
}

export const splitId = (value: string): IdParts => {
  const underscore = value.indexOf("_")
  if (underscore === -1) {
    return { prefix: "", tail: value.length > 10 ? `…${value.slice(-6)}` : value }
  }
  return {
    prefix: value.slice(0, underscore + 1),
    tail: value.length > underscore + 7 ? `…${value.slice(-6)}` : value.slice(underscore + 1)
  }
}

const formatAbsolute = (moment: DateTime.Utc): string =>
  `${DateTime.formatIso(moment).slice(0, 19).replace("T", " ")} UTC`

export const countLabel = (value: number, noun: string, plural = `${noun}s`): string =>
  `${value.toLocaleString("en-US")} ${value === 1 ? noun : plural}`

export const relativeLabel = (moment: DateTime.Utc, now: DateTime.Utc): string => {
  const seconds = Math.round((DateTime.toEpochMillis(now) - DateTime.toEpochMillis(moment)) / 1000)
  const future = seconds < 0
  const magnitude = Math.abs(seconds)
  if (magnitude >= 2_592_000) {
    return formatAbsolute(moment).slice(0, 10)
  }
  const text =
    magnitude < 45
      ? "just now"
      : magnitude < 3600
        ? countLabel(Math.round(magnitude / 60), "min")
        : magnitude < 86_400
          ? countLabel(Math.round(magnitude / 3600), "hour")
          : countLabel(Math.round(magnitude / 86_400), "day")
  if (text === "just now") {
    return text
  }
  return future ? `in ${text}` : `${text} ago`
}

export const RelativeTime = <M>(h: Html.H<M>, moment: DateTime.Utc) =>
  h.time
    .class("ds-time")
    .attr("datetime", DateTime.formatIso(moment))
    .attr("data-tip", formatAbsolute(moment))
    .attr("tabindex", "0")
    .children(relativeLabel(moment, DateTime.nowUnsafe()))

export const AbsoluteTime = <M>(h: Html.H<M>, moment: DateTime.Utc) =>
  h.time
    .class("ds-time")
    .attr("datetime", DateTime.formatIso(moment))
    .attr("data-tip", relativeLabel(moment, DateTime.nowUnsafe()))
    .attr("tabindex", "0")
    .children(formatAbsolute(moment).slice(0, 16))

export const KeyValue = <M>(
  h: Html.H<M>,
  rows: ReadonlyArray<readonly [string, View.Children<M, never>[number]]>
) =>
  h.dl.class("ds-kv").children(
    rows.flatMap(([key, value]) => [h.dt.children(key), h.dd.children(value)])
  )

export const Facts = <M>(
  h: Html.H<M>,
  rows: ReadonlyArray<readonly [string, View.Children<M, never>[number]]>
) =>
  h.div.class("ds-facts").children(
    rows.map(([label, value]) =>
      h.div.key(label).class("ds-fact").children(
        h.span.class("ds-fact-label").children(label),
        h.span.class("ds-fact-value").children(value)
      )
    )
  )

export interface SegmentOption<V, M = never> {
  readonly value: V
  readonly label: string
  readonly icon?: IconName
  /** A mark drawn before the label, such as a brand. */
  readonly mark?: View.Input<M>
}

export const Segmented = <M, V extends string>(
  h: Html.H<M>,
  options: {
    readonly label: string
    readonly value: V
    readonly segments: ReadonlyArray<SegmentOption<V, M>>
    readonly onPick: (value: V) => M
  }
) =>
  h.div.class("ds-seg").attr("role", "group").attr("aria-label", options.label).children(
    options.segments.map((segment) =>
      h.button
        .key(segment.value)
        .attr("type", "button")
        .attr("aria-pressed", segment.value === options.value ? "true" : "false")
        .on("click", options.onPick(segment.value))
        .children(
          segment.mark,
          segment.icon === undefined ? undefined : Icon(h, { name: segment.icon, size: 16 }),
          segment.label
        )
    )
  )

export interface BarRow {
  readonly key: string
  readonly label: string
  readonly value: string
  readonly share: number
  readonly note?: string
  readonly tone?: "accent" | "low"
}

export const BarList = <M, C extends AnyInput<M> = never>(
  h: Html.H<M>,
  options: {
    readonly label: string
    readonly rows: ReadonlyArray<BarRow>
    readonly empty?: C
  }
) => {
  if (options.rows.length === 0) {
    return h.div.class("ds-bars").children(options.empty)
  }
  return h.div
    .class("ds-bars")
    .attr("role", "list")
    .attr("aria-label", options.label)
    .children(
      options.rows.map((row) =>
        h.div.key(row.key).class("ds-bar-row").attr("role", "listitem").children(
          h.div.class("ds-bar-head").children(
            h.span.class("ds-bar-label").children(row.label),
            row.note === undefined ? undefined : h.span.class("ds-bar-note").children(row.note),
            h.span.class("ds-bar-value").children(row.value)
          ),
          h.div.class("ds-bar-track").children(
            h.div
              .class("ds-bar-fill", row.tone === "low" && "ds-bar-fill-low")
              .style({ width: `${Math.max(0, Math.min(1, row.share)) * 100}%` })
          )
        )
      )
    )
}

export const Metrics = <M, C extends AnyInput<M>>(
  h: Html.H<M>,
  items: ReadonlyArray<{ readonly label: string; readonly value: C; readonly hint?: string }>
) =>
  h.div.class("ds-metrics").children(
    items.map((item) =>
      h.div.key(item.label).class("ds-metric").children(
        h.span.class("ds-metric-label").children(item.label),
        h.span.class("ds-metric-value").children(item.value),
        item.hint === undefined ? undefined : h.span.class("ds-metric-hint").children(item.hint)
      )
    )
  )

export const Notice = <M, C extends AnyInput<M>>(
  h: Html.H<M>,
  options: { readonly children: C; readonly tone?: "accent" | "danger" }
) =>
  h.p
    .class("ds-notice", options.tone === "danger" && "ds-notice-danger")
    .attr("role", "status")
    .children(
      Icon(h, { name: options.tone === "danger" ? "alertDiamond" : "info", size: 16 }),
      options.children
    )

export const Tooltip = <M, C extends AnyInput<M>>(
  h: Html.H<M>,
  options: { readonly label: string; readonly children: C }
) =>
  FluidTooltip(h, {
    key: options.label,
    props: { content: options.label, radius: "rounded" },
    trigger: (element) => element.children(options.children)
  })

export const StatusPill = Badge

export const Toast = <M>(
  h: Html.H<M>,
  message: string,
  options?: { readonly inline?: boolean; readonly life?: boolean }
) =>
  h.div
    .class("ds-toast", options?.inline === true && "ds-toast-static")
    .attr("role", "status")
    .attr("data-life", options?.life === true ? "true" : undefined)
    .children(Icon(h, { name: "checkCircle", size: 16 }), message)
