import {
  CodeIcon,
  Home03Icon,
  Invoice03Icon,
  MoneySendSquareIcon,
  PackageIcon,
  PlugSocketIcon,
  RepeatIcon,
  Settings02Icon
} from "@hugeicons/core-free-icons"
import type { IconShape } from "@zepay/kit/parts/icon"

export interface Place {
  readonly to: "/" | "/payments" | "/products" | "/subscriptions" | "/payouts" | "/providers" | "/developers" | "/settings"
  readonly label: string
  readonly icon: IconShape
}

export const home: Place = { to: "/", label: "Home", icon: Home03Icon }
export const payments: Place = { to: "/payments", label: "Payments", icon: Invoice03Icon }
export const products: Place = { to: "/products", label: "Products", icon: PackageIcon }
export const subscriptions: Place = { to: "/subscriptions", label: "Subscriptions", icon: RepeatIcon }
export const payouts: Place = { to: "/payouts", label: "Payouts", icon: MoneySendSquareIcon }
export const providers: Place = { to: "/providers", label: "Providers", icon: PlugSocketIcon }
export const developers: Place = { to: "/developers", label: "Developers", icon: CodeIcon }
export const settings: Place = { to: "/settings", label: "Settings", icon: Settings02Icon }

export const places: ReadonlyArray<Place> = [home, payments, products, subscriptions, payouts, providers, developers, settings]
