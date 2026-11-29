import type { Html } from "@effect/ui/html"
import type { View } from "@effect/ui"

export interface BarRow {
  readonly key: string
  readonly label: string
  readonly value: string
  readonly share: number
  readonly note?: string | undefined
}

// A share bar per row. Widths are the only thing CSS computes from data, so
// the bar always matches the number printed beside it.
export const BarList = <M, C extends View.Input<M>>(
  h: Html.H<M>,
  options: {
    readonly label: string
    readonly rows: ReadonlyArray<BarRow>
    readonly empty?: C
  }
) => {
  if (options.rows.length === 0) {
    return h.div.class("bars").children(options.empty)
  }
  return h.div
    .class("bars")
    .attr("role", "list")
    .attr("aria-label", options.label)
    .children(
      options.rows.map((row) =>
        h.div.key(row.key).class("bar-row").attr("role", "listitem").children(
          h.div.class("bar-head").children(
            h.span.class("bar-label").children(row.label),
            row.note === undefined ? undefined : h.span.class("bar-note").children(row.note),
            h.span.class("bar-value num").children(row.value)
          ),
          h.div.class("bar-track").children(
            h.div
              .class("bar-fill")
              .style({ width: `${Math.max(0, Math.min(1, row.share)) * 100}%` })
          )
        )
      )
    )
}
