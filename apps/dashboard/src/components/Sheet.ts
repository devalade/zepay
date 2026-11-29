import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { ExternalIcon } from "./Icons.ts"

export const PageHead = <M, A extends View.Input<M>>(
  h: Html.H<M>,
  options: {
    readonly title: string
    readonly hint: string
    readonly actions?: A
  }
) =>
  h.header.class("page-head").children(
    h.div.class("page-head-copy").children(
      h.h1.class("page-title").children(options.title),
      h.p.class("page-hint").children(options.hint)
    ),
    options.actions === undefined ? undefined : h.div.class("page-actions").children(options.actions)
  )

export const Sheet = <M, C extends View.Input<M>, A extends View.Input<M>>(
  h: Html.H<M>,
  options: {
    readonly title: string
    readonly hint?: string
    readonly action?: A
    readonly children: C
  }
) =>
  h.section.class("sheet").children(
    h.header.class("card-head").children(
      h.div.class("card-head-copy").children(
        h.h2.class("card-title").children(options.title),
        options.hint === undefined ? undefined : h.p.class("card-hint").children(options.hint)
      ),
      options.action === undefined ? undefined : h.div.class("page-actions").children(options.action)
    ),
    h.div.class("sheet-body").children(options.children)
  )

export const LinkMore = <M>(h: Html.H<M>, options: { readonly href: string; readonly label: string }) =>
  h.a.class("link-more").attr("href", options.href).children(
    options.label,
    h.span.children(ExternalIcon(h))
  )

export const Metric = <M>(
  h: Html.H<M>,
  options: {
    readonly label: string
    readonly value: string
    readonly unit?: string
    readonly lines?: ReadonlyArray<string>
    readonly hint?: string
  }
) =>
  h.div.class("metric").children(
    h.p.class("metric-label").children(options.label),
    h.p.class("metric-value").children(
      options.value,
      options.unit === undefined ? undefined : h.span.class("metric-unit").children(` ${options.unit}`)
    ),
    ...(options.lines ?? []).map((line) => h.p.class("metric-line").children(line)),
    options.hint === undefined ? undefined : h.p.class("metric-hint").children(options.hint)
  )

export const StatStrip = <M>(
  h: Html.H<M>,
  items: ReadonlyArray<{ readonly label: string; readonly value: string }>
) =>
  h.div.class("stat-strip").children(
    items.map((item) =>
      h.div.key(item.label).class("stat").children(
        h.span.class("stat-label").children(item.label),
        h.span.class("stat-value").children(item.value)
      )
    )
  )

export const KeyValue = <M>(h: Html.H<M>, rows: ReadonlyArray<readonly [string, string]>) =>
  h.dl.class("kv").children(
    rows.flatMap(([key, value]) => [h.dt.children(key), h.dd.children(value)])
  )
