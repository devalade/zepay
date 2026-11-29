import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Icon } from "@zepay/ui"
import type { IconName } from "@zepay/ui"

export interface OrderLine {
  readonly label: string
  readonly value: string
}

/**
 * What the shopper is paying for, drawn the same way on the payment page and
 * on the hosted checkout, so choosing a price hands over to one page, not two.
 */
export interface OrderView {
  readonly sellerName: string
  readonly productName: string
  readonly imageUrl?: string
  /** "₦15,000.00", the amount that leaves the account. */
  readonly total: string
  /** "per month" for a recurring price, undefined for a one-time one. */
  readonly interval?: string
  readonly lines: ReadonlyArray<OrderLine>
  /** "Converted from $5.00", only when the shopper pays a converted amount. */
  readonly convertedFrom?: string
}

const initialsOf = (name: string): string => {
  const words = name
    .split(/\s+/u)
    .map((word) => word.replaceAll(/[^\p{L}\p{N}]/gu, ""))
    .filter((word) => word.length > 1 && word.toLowerCase() !== "of" && word.toLowerCase() !== "and")
  const first = words[0]?.[0] ?? "Z"
  const second = words[1]?.[0] ?? ""
  return `${first}${second}`.toUpperCase()
}

export interface ShellOptions<M, C, E> {
  readonly order: OrderView
  readonly detailsOpen: boolean
  readonly onToggleDetails: () => M
  readonly currency?: E
  readonly children: C
}

/**
 * Two panels: the order on a tinted background, the payment on white. On a
 * phone the order folds into a bar above the payment, with a toggle for the
 * picture and the line items.
 */
export const CheckoutShell = <M, C extends View.Input<M>, E extends View.Input<M>>(
  h: Html.H<M>,
  options: ShellOptions<M, C, E>
) => {
  const { order } = options
  return h.div.class("checkout").children(
    h.aside.class("order-panel").children(
      h.div.class("order-inner").children(
        h.div.class("order-head").children(
          h.span.class("seller-mark").attr("aria-hidden", "true").children(initialsOf(order.sellerName)),
          h.span.class("seller-name").children(order.sellerName),
          h.button
            .class("order-toggle")
            .attr("type", "button")
            .attr("aria-expanded", String(options.detailsOpen))
            .on("click", options.onToggleDetails())
            .children(options.detailsOpen ? "Hide details" : "Details")
        ),
        h.div.class("order-compact").children(
          h.span.class("order-compact-name").children(order.productName),
          h.span.class("order-compact-sep").attr("aria-hidden", "true").children("·"),
          h.span.class("order-compact-price").children(order.total)
        ),
        h.div.class("order-detail", options.detailsOpen && "is-open").children(
          h.h1.class("order-title").children(order.productName),
          order.imageUrl === undefined
            ? undefined
            : h.img
                .class("order-image")
                .attr("src", order.imageUrl)
                .attr("alt", "")
                .attr("loading", "lazy"),
          h.p.class("order-price").children(
            h.span.class("order-amount").children(order.total),
            order.interval === undefined
              ? undefined
              : h.span.class("order-interval").children(` per ${order.interval}`)
          ),
          options.currency === undefined ? undefined : h.div.class("order-currency").children(options.currency),
          h.dl.class("order-lines").children(
            order.lines.map((line) =>
              h.div.key(line.label).class("order-line").children(
                h.dt.children(line.label),
                h.dd.children(line.value)
              )
            ),
            h.div.class("order-line", "order-total").children(
              h.dt.children("Total"),
              h.dd.children(order.total)
            )
          ),
          order.convertedFrom === undefined
            ? undefined
            : h.p.class("order-converted").children(
                Icon(h, { name: "info", size: 16 }),
                order.convertedFrom
              )
        )
      )
    ),
    h.main.class("pay-panel").children(h.div.class("pay-inner").children(options.children))
  )
}

export type IconNameOf = IconName
