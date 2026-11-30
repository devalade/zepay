import type { Html } from "@effect/ui/html"
import type { PaymentIntent } from "@zepay/domain"
import type { PaymentMethodKind } from "@zepay/connectors"
import { Icon, MethodIcon } from "@zepay/ui"
import type { IconName } from "@zepay/ui"
import { paymentStatusOf } from "#domain/status"

export const paymentMethodIconFor = (kind: PaymentMethodKind): IconName => {
  switch (kind) {
    case "mobile_money":
      return "mobile"
    case "bank_transfer":
      return "bank"
    case "wallet_redirect":
      return "wallet"
    case "card":
      return "card"
  }
}

const methodIcon = (payment: PaymentIntent): IconName =>
  payment.paymentMethod === undefined ? "card" : paymentMethodIconFor(payment.paymentMethod._tag)

const methodLabel = (payment: PaymentIntent): string => {
  switch (payment.paymentMethod?._tag) {
    case "mobile_money":
      return "Mobile money"
    case "bank_transfer":
      return "Bank transfer"
    case "wallet_redirect":
      return "Wallet"
    case "card":
      return "Card"
    default:
      return "Not set"
  }
}

// The tile takes the row's status tone, read through the same function as the
// badge, so the method icon and the badge cannot disagree.
export const PaymentMethodIcon = <M>(h: Html.H<M>, payment: PaymentIntent) =>
  MethodIcon(h, { icon: methodIcon(payment), tone: paymentStatusOf(payment).tone })

export const PaymentMethodChip = <M>(
  h: Html.H<M>,
  payment: PaymentIntent,
  networkToken: boolean
) =>
  h.span.class("ds-method-chip").children(
    Icon(h, { name: methodIcon(payment), size: 16 }),
    h.span.children(networkToken ? "Network token" : methodLabel(payment))
  )
