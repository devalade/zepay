import type { Html } from "@effect/ui/html"
import type { Tone } from "#domain/tone"

export const Badge = <M>(h: Html.H<M>, label: string, tone: Tone) =>
  h.span.class(`pill pill-${tone}`).children(h.span.class("dot"), label)
