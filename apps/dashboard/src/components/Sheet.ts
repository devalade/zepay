import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"

export const PageHead = <M>(h: Html.H<M>, options: { readonly title: string; readonly hint: string }) =>
  h.header.class("page-head").children(h.h1.children(options.title), h.p.class("hint").children(options.hint))

export const Sheet = <M, C extends View.Input<M>>(
  h: Html.H<M>,
  options: {
    readonly title: string
    readonly hint?: string
    readonly children: C
  }
) =>
  h.section.class("sheet").children(
    h.header.class("sheet-head").children(
      h.h2.children(options.title),
      options.hint === undefined ? undefined : h.p.class("hint").children(options.hint)
    ),
    h.div.class("sheet-body").children(options.children)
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

export const KeyValue = <M>(h: Html.H<M>, rows: ReadonlyArray<readonly [string, string]>) =>
  h.dl.class("kv").children(
    rows.flatMap(([key, value]) => [h.dt.children(key), h.dd.children(value)])
  )
