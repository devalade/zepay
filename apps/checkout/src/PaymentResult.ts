import { Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { ProductId } from "@zepay/domain"
import { Icon } from "@zepay/ui"
import { Schema } from "effect"

export const PaymentResultNoDeps = Html.component({
  name: "PaymentResult",
  props: Schema.Struct({
    productId: ProductId,
    outcome: Schema.Literals(["success", "failure"])
  }),
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({})
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: (h) => [
    Head.title(h.props.outcome === "success" ? "Payment received" : "Payment not completed")
  ],
  view: (h) =>
    h.main.class("checkout-wait").children(
      h.div.class("wait-card").children(
        h.header.class("pay-head").children(
          h.span.class("brand-mark").attr("aria-hidden", "true").children(
            Icon(h, { name: "routing", size: 16 })
          ),
          h.span.class("brand-note").children("Payment")
        ),
        h.section.class("panel", h.props.outcome === "success" && "panel-done").children(
          h.div.class("panel-check").children(
            Icon(h, { name: h.props.outcome === "success" ? "checkCircle" : "alertDiamond", size: 20 })
          ),
          h.h1.class("panel-title").children(
            h.props.outcome === "success" ? "Payment received" : "Payment not completed"
          ),
          h.p.class("panel-body").children(
            h.props.outcome === "success"
              ? "The merchant has your payment."
              : "This payment did not go through. You can try again."
          ),
          h.a
            .class("ds-btn ds-btn-secondary")
            .attr("href", `/p/${h.props.productId}`)
            .children(
              h.props.outcome === "success" ? "Back to the product" : "Try the payment again"
            )
        )
      )
    )
})
