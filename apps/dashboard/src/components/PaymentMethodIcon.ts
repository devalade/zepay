import type { Html } from "@effect/ui/html"
import type { PaymentIntent } from "@zepay/domain"
import { MethodIcon } from "@zepay/ui"
import type { IconName } from "@zepay/ui"
import { paymentStatusOf } from "#domain/status"

const methodIcon = (payment: PaymentIntent): IconName => {
  switch (payment.paymentMethod?._tag) {
    case "mobile_money":
      return "mobile"
    case "bank_transfer":
      return "bank"
    case "wallet_redirect":
      return "wallet"
    default:
      return "card"
  }
}

// The tile takes the row's status tone, read through the same function as the
// badge, so the method icon and the badge cannot disagree.
export const PaymentMethodIcon = <M>(h: Html.H<M>, payment: PaymentIntent) =>
  MethodIcon(h, { icon: methodIcon(payment), tone: paymentStatusOf(payment).tone })
