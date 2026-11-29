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
  readonly description?: string
  /** Every picture the seller uploaded, cover first. */
  readonly images: ReadonlyArray<string>
  /** "₦15,000.00", the amount that leaves the account. */
  readonly total: string
  /** "per month" for a recurring price, undefined for a one-time one. */
  readonly interval?: "month" | "year"
  readonly lines: ReadonlyArray<OrderLine>
  /** "Converted from $5.00", only when the shopper pays a converted amount. */
  readonly convertedFrom?: string
  /** "1,363.10", the rate behind a converted amount. */
  readonly convertedRate?: string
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

const rateText = (rate: string): string => {
  const parsed = Number(rate)
  if (!Number.isFinite(parsed)) {
    return rate
  }
  return new Intl.NumberFormat("en", { maximumSignificantDigits: 4 }).format(parsed)
}

const captionOf = (order: OrderView): string | undefined =>
  order.interval === "month" ? "per month" : order.interval === "year" ? "per year" : undefined

const Gallery = <M>(
  h: Html.H<M>,
  options: {
    readonly images: ReadonlyArray<string>
    readonly alt: string
    readonly index: number
    readonly onPick: (index: number) => M
    readonly onPress: (x: number) => M
    readonly onRelease: (x: number) => M
  }
) => {
  const index = Math.min(Math.max(options.index, 0), Math.max(options.images.length - 1, 0))
  const current = options.images[index]
  return h.div.class("gallery").children(
    h.div
      .class("gallery-frame")
      .on("pointerdown", ({ x }) => options.onPress(x), { capturePointer: true })
      .on("pointerup", ({ x }) => options.onRelease(x))
      .children(
        h.span.class("gallery-plate").attr("aria-hidden", "true"),
        current === undefined
          ? undefined
          : h.img
              .key(current)
              .class("gallery-image")
              .attrs({
                src: current,
                alt: options.alt,
                loading: "lazy",
                decoding: "async"
              })
      ),
    options.images.length > 1
      ? h.div
          .class("gallery-thumbs")
          .attr("role", "group")
          .attr("aria-label", "Pictures of this product")
          .children(
            options.images.map((url, at) =>
              h.button
                .key(url)
                .class("gallery-thumb", at === index && "is-current")
                .attr("type", "button")
                .attr("aria-pressed", String(at === index))
                .attr("aria-label", `Show picture ${at + 1} of ${options.images.length}`)
                .on("click", options.onPick(at))
                .children(
                  h.img.attrs({ src: url, alt: "", loading: "lazy", decoding: "async" })
                )
            )
          )
      : undefined
  )
}

export interface ShellOptions<M, C, E, P> {
  readonly order: OrderView
  /** Undefined when the page is the shopper's starting point, so no arrow is drawn. */
  readonly onBack?: (() => M) | undefined
  readonly detailsOpen: boolean
  readonly onToggleDetails: () => M
  /** The picture on show, and what picking another one sends. */
  readonly picture: number
  readonly onPickPicture: (index: number) => M
  /** Where a press on the frame started and ended, so a phone can swipe. */
  readonly onPicturePress: (x: number) => M
  readonly onPictureRelease: (x: number) => M
  readonly currency?: E
  readonly extras?: P
  readonly children: C
}

const Description = <M>(h: Html.H<M>, text: string) =>
  text.length <= 110
    ? h.p.class("order-desc-text").children(text)
    : h.details.class("order-desc").children(
        h.summary.class("order-desc-summary").children(
          h.span.class("order-desc-text").children(text),
          h.span.class("order-desc-more").children("More"),
          h.span.class("order-desc-less").children("Less")
        )
      )

/**
 * Two panels: the order on a tinted background, the payment on white. On a
 * phone the order folds into a bar above the payment, with a toggle for the
 * pictures and the price.
 */
export const CheckoutShell = <M, C extends View.Input<M>, E extends View.Input<M>, P extends View.Input<M>>(
  h: Html.H<M>,
  options: ShellOptions<M, C, E, P>
) => {
  const { order } = options
  const pictures = order.images
  return h.div.class("checkout").children(
    h.aside.class("order-panel").children(
      h.div.class("order-inner").children(
        h.div.class("order-head").children(
          options.onBack === undefined
            ? undefined
            : h.button
                .class("order-back")
                .attr("type", "button")
                .attr("aria-label", "Go back")
                .on("click", options.onBack())
                .children(Icon(h, { name: "arrowLeft", size: 16 })),
          h.span.class("seller-mark").attr("aria-hidden", "true").children(initialsOf(order.sellerName)),
          h.span.class("seller-name").children(order.sellerName),
          h.button
            .class("order-toggle")
            .attr("type", "button")
            .attr("aria-expanded", String(options.detailsOpen))
            .on("click", options.onToggleDetails())
            .children(options.detailsOpen ? "Hide details" : "Details")
        ),
        h.div.class("order-compact", options.detailsOpen && "is-hidden").children(
          h.span.class("order-compact-name").children(order.productName),
          h.span.class("order-compact-sep").attr("aria-hidden", "true").children("·"),
          h.span.class("order-compact-price").children(order.total)
        ),
        h.div.class("order-detail", options.detailsOpen && "is-open").children(
          h.h1.class("order-title").children(order.productName),
          order.description === undefined ? undefined : Description(h, order.description),
          h.div.class("order-pricing").children(
            h.p.class("order-price").children(
              h.span.class("order-amount").children(order.total),
              captionOf(order) === undefined
                ? undefined
                : h.span.class("order-interval").children(captionOf(order))
            ),
            options.currency === undefined
              ? undefined
              : h.div.class("order-currency").children(options.currency)
          ),
          order.convertedFrom === undefined
            ? undefined
            : h.p.class("order-converted").children(
                order.convertedRate === undefined
                  ? order.convertedFrom
                  : `${order.convertedFrom} at ${rateText(order.convertedRate)}`
              ),
          options.extras === undefined ? undefined : options.extras,
          pictures.length === 0
            ? undefined
            : Gallery(h, {
                images: pictures,
                alt: order.productName,
                index: options.picture,
                onPick: options.onPickPicture,
                onPress: options.onPicturePress,
                onRelease: options.onPictureRelease
              }),
          order.lines.length <= 1
            ? undefined
            : h.dl.class("order-lines").children(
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
              )
        ),
        h.footer.class("order-foot").children(
          h.span.class("order-foot-brand").children("Powered by Zepay"),
          h.span.class("order-foot-sep").attr("aria-hidden", "true").children("·"),
          h.span.children("Terms"),
          h.span.class("order-foot-sep").attr("aria-hidden", "true").children("·"),
          h.span.children("Privacy")
        )
      )
    ),
    h.main.class("pay-panel").children(h.div.class("pay-inner").children(options.children))
  )
}

export type IconNameOf = IconName
