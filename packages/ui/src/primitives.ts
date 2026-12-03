import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { DateTime } from "effect"
import { Icon } from "./Icon.ts"
import type { IconName } from "./Icon.ts"

export type Tone = "ok" | "warn" | "danger" | "neutral" | "accent"

const buttonClass = (variant: "primary" | "secondary" | "soft" | "ghost" | "danger", size: "md" | "sm", block: boolean): string => {
  const classes = ["ds-btn"]
  if (variant !== "secondary") {
    classes.push(`ds-btn-${variant}`)
  }
  if (size === "sm") {
    classes.push("ds-btn-sm")
  }
  if (block) {
    classes.push("ds-btn-block")
  }
  return classes.join(" ")
}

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

export const Button = <M>(h: Html.H<M>, options: ButtonOptions) =>
  h.button
    .class(buttonClass(options.variant ?? "secondary", options.size ?? "md", options.block === true))
    .attr("type", options.type ?? "button")
    .attr("disabled", options.disabled === true ? "true" : undefined)
    .attr("data-loading", options.loading === true ? "true" : undefined)
    .attr("aria-busy", options.loading === true ? "true" : undefined)
    .children(
      options.loading === true ? h.span.class("ds-spinner").attr("aria-hidden", "true") : undefined,
      h.span.class("ds-btn-label").children(
        options.icon === undefined ? undefined : Icon(h, { name: options.icon, size: 16 }),
        options.label
      )
    )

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
  h.button
    .class(
      buttonClass(options.variant ?? "secondary", "sm", false),
      "ds-btn-icon"
    )
    .attr("type", "button")
    .attr("aria-label", options.label)
    .attr("data-tip", options.tooltip ?? options.label)
    .attr("disabled", options.disabled === true ? "true" : undefined)
    .children(Icon(h, { name: options.icon, size: 16 }))

export const Badge = <M>(h: Html.H<M>, label: string, tone: Tone = "neutral") =>
  h.span.class("ds-badge", `ds-badge-${tone}`).children(
    tone === "neutral" ? undefined : h.span.class("ds-live-dot").attr("aria-hidden", "true"),
    h.span.class("ds-badge-label").children(label)
  )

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

export const Section = <M, C extends View.Input<M>, A extends View.Input<M>>(
  h: Html.H<M>,
  options: SectionOptions<C, A>
) =>
  h.section.class("ds-card").children(
    h.header.class("ds-section-head").children(
      h.div.class("ds-section-copy").children(
        h.h2.class("ds-section-title").children(options.title),
        options.subtitle === undefined ? undefined : h.span.class("ds-section-subtitle").children(options.subtitle)
      ),
      options.actions === undefined ? undefined : h.div.class("ds-section-actions").children(options.actions)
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

export const PageHead = <M, A extends View.Input<M>, D extends View.Input<M> = never>(
  h: Html.H<M>,
  options: PageHeadOptions<A, D>
) =>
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

export const EmptyState = <M, A extends View.Input<M>>(h: Html.H<M>, options: EmptyStateOptions<A>) =>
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

export const BarList = <M, C extends View.Input<M>>(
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

export const Metrics = <M, C extends View.Input<M>>(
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

export const Notice = <M, C extends View.Input<M>>(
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

export const Tooltip = <M, C extends View.Input<M>>(
  h: Html.H<M>,
  options: { readonly label: string; readonly children: C }
) =>
  h.span.class("ds-tip").attr("data-tip", options.label).attr("tabindex", "0").children(options.children)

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
