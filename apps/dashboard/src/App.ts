import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"

export const AppMessage = UiSchema.TaggedEnum({
  ClickedCount: {},
  ClickedReset: {}
})

export const App = Html.component({
  name: "App",
  model: Schema.Struct({ clicks: Schema.Number }),
  message: AppMessage
}).make({
  init: () => ({ clicks: 0 }),
  update: {
    ClickedCount: ($) => $.evolve({ clicks: ($.model.clicks + 1) }),
    ClickedReset: ($) => $.evolve({ clicks: 0 })
  },
  view: (h, model) =>
    h.main.class("app").children(
      h.h1.children("Zepay"),
      h.p.class("tagline").children("Payment orchestration console"),
      h.button.on("click", AppMessage.ClickedCount()).children("Count"),
      h.button.on("click", AppMessage.ClickedReset()).children("Reset"),
      h.output.attr("aria-label", "clicks").children(String(model.clicks))
    )
})
