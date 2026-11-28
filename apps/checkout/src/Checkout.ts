import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"

export const CheckoutMessage = UiSchema.TaggedEnum({
  ClickedPay: {}
})

export const Checkout = Html.component({
  name: "Checkout",
  model: Schema.Struct({ started: Schema.Boolean }),
  message: CheckoutMessage
}).make({
  init: () => ({ started: false }),
  update: {
    ClickedPay: ($) => $.evolve({ started: true })
  },
  view: (h, model) =>
    h.main.class("checkout").children(
      h.h1.children("Zepay checkout"),
      h.button.on("click", CheckoutMessage.ClickedPay()).children("Pay"),
      h.output.class("status").children(model.started ? "Preparing payment" : "Ready")
    )
})
