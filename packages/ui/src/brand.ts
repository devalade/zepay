import type { Html } from "@effect/ui/html"
import { Icon } from "./Icon.ts"
import type { IconName } from "./Icon.ts"
import adyen from "./brands/adyen.svg?url"
import airtel from "./brands/airtel.svg?url"
import celtiis from "./brands/celtiis.svg?url"
import checkout from "./brands/checkout.png?url"
import fedapay from "./brands/fedapay.svg?url"
import feexpay from "./brands/feexpay.png?url"
import flutterwave from "./brands/flutterwave.png?url"
import kkiapay from "./brands/kkiapay.png?url"
import moov from "./brands/moov.png?url"
import mpesa from "./brands/mpesa.png?url"
import mtn from "./brands/mtn.svg?url"
import orange from "./brands/orange.png?url"
import pawapay from "./brands/pawapay.png?url"
import payplus from "./brands/payplus.png?url"
import paystack from "./brands/paystack.png?url"
import stripe from "./brands/stripe.svg?url"
import wave from "./brands/wave.png?url"

/**
 * The mark a provider or a network shows. A brand with an official file shows
 * that file; the Sandbox simulator shows a Hugeicons glyph; anything else
 * falls back to a lettered tile, never a drawn imitation.
 */
export type BrandMark =
  | { readonly _tag: "image"; readonly src: string }
  | { readonly _tag: "icon"; readonly icon: IconName }
  | { readonly _tag: "letter"; readonly letter: string }

const images = new Map<string, string>([
  ["stripe", stripe],
  ["adyen", adyen],
  ["checkout", checkout],
  ["paystack", paystack],
  ["flutterwave", flutterwave],
  ["pawapay", pawapay],
  ["fedapay", fedapay],
  ["feexpay", feexpay],
  ["payplus", payplus],
  ["kkiapay", kkiapay],
  ["mtn", mtn],
  ["orange", orange],
  ["mpesa", mpesa],
  ["moov", moov],
  ["wave", wave],
  ["celtiis", celtiis],
  ["airtel", airtel]
])

const glyphs = new Map<string, IconName>([["simulator", "cpu"]])

const letterOf = (brand: string, name: string | undefined): string => {
  const source = (name ?? brand).trim()
  return source === "" ? "?" : source.charAt(0).toUpperCase()
}

export const brandMarkOf = (brand: string, name?: string): BrandMark => {
  const src = images.get(brand)
  if (src !== undefined) {
    return { _tag: "image", src }
  }
  const icon = glyphs.get(brand)
  if (icon !== undefined) {
    return { _tag: "icon", icon }
  }
  return { _tag: "letter", letter: letterOf(brand, name) }
}

export interface BrandMarkOptions {
  /** A provider logo id or a mobile money network id. */
  readonly brand: string
  /** The name shown beside the mark, used for the lettered tile. */
  readonly name?: string
  readonly size?: 16 | 20 | 32
}

/**
 * A brand mark on a rounded tile. The tile keeps a light ground in both themes
 * so a dark or coloured official mark stays legible, and `color-scheme: light`
 * stops an SVG that carries a dark-mode variant from switching its own colours.
 */
export const BrandMark = <M>(h: Html.H<M>, options: BrandMarkOptions) => {
  const mark = brandMarkOf(options.brand, options.name)
  const size = options.size ?? 20
  return h.span
    .class("ds-brand", `ds-brand-${size}`)
    .attr("aria-hidden", "true")
    .children(
      mark._tag === "image"
        ? h.img.class("ds-brand-image").attrs({
          src: mark.src,
          alt: "",
          width: String(size),
          height: String(size),
          loading: "lazy",
          decoding: "async"
        })
        : mark._tag === "icon"
          ? h.span.class("ds-brand-glyph").children(Icon(h, { name: mark.icon, size: size === 32 ? 20 : 16 }))
          : h.span.class("ds-brand-letter").children(mark.letter)
    )
}
