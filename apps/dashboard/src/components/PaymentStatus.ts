import type { Html } from "@effect/ui/html"
import type { PaymentIntent } from "@zepay/domain"
import { Badge } from "@zepay/ui"
import { paymentStatusOf } from "#domain/status"

// The one status pill: a plain payment keeps its state name, while a failed
// payment reads as a decline (with the reason) or a provider outage.
export const PaymentStatus = <M>(h: Html.H<M>, payment: PaymentIntent) => {
  const status = paymentStatusOf(payment)
  return h.span.class("ds-status").children(
    Badge(h, status.label, status.tone),
    status.hint === undefined ? undefined : h.span.class("ds-status-hint").children(status.hint)
  )
}
