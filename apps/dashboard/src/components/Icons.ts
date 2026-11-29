import type { Html } from "@effect/ui/html"

type H<M> = Html.H<M>

const stroke = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "1.7",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": "true"
} as const

const icon = <M>(h: H<M>, path: string, extra?: string) =>
  h.svg.class("icon").attrs(stroke).children(h.path.attr("d", path), extra === undefined ? undefined : h.path.attr("d", extra))

export const LogoMark = <M>(h: H<M>) =>
  h.svg.attrs({ viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": "true" }).children(
    h.path.attr("d", "M6 5.5h12l-8.4 9.7H18V19H6l8.4-9.7H6V5.5z")
  )

export const SearchIcon = <M>(h: H<M>) =>
  icon(h, "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z", "M20 20l-3.2-3.2")

export const MenuIcon = <M>(h: H<M>) => icon(h, "M4 7h16M4 12h16M4 17h16")
export const CloseIcon = <M>(h: H<M>) => icon(h, "M6 6l12 12M18 6L6 18")

export const OverviewIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.rect.attrs({ x: "4", y: "4", width: "6", height: "6", rx: "1.4" }),
    h.rect.attrs({ x: "14", y: "4", width: "6", height: "6", rx: "1.4" }),
    h.rect.attrs({ x: "4", y: "14", width: "6", height: "6", rx: "1.4" }),
    h.rect.attrs({ x: "14", y: "14", width: "6", height: "6", rx: "1.4" })
  )

export const PaymentsIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.rect.attrs({ x: "3", y: "5", width: "18", height: "14", rx: "2.2" }),
    h.path.attr("d", "M3 10h18"),
    h.path.attr("d", "M7 15h4")
  )

export const RefundsIcon = <M>(h: H<M>) => icon(h, "M4 10a7 7 0 1 1 2 5", "M4 5v5h5")

export const ProvidersIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.path.attr("d", "M12 3l8 4.5-8 4.5-8-4.5L12 3z"),
    h.path.attr("d", "M4 12l8 4.5 8-4.5"),
    h.path.attr("d", "M4 16.5L12 21l8-4.5")
  )

export const RoutingIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.circle.attrs({ cx: "6", cy: "6", r: "2.2" }),
    h.circle.attrs({ cx: "18", cy: "18", r: "2.2" }),
    h.path.attr("d", "M6 8.2v4.3a4 4 0 0 0 4 4h3"),
    h.path.attr("d", "M18 15.8v-4.3a4 4 0 0 0-4-4h-3")
  )

export const WebhooksIcon = <M>(h: H<M>) => icon(h, "M13 3L5 14h6l-1 7 8-11h-6l1-7z")

export const ErrorsIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.path.attr("d", "M12 4l8.5 15h-17L12 4z"),
    h.path.attr("d", "M12 10v4"),
    h.path.attr("d", "M12 17h.01")
  )

export const KeysIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.circle.attrs({ cx: "8", cy: "8", r: "3.4" }),
    h.path.attr("d", "M10.5 10.5L20 20"),
    h.path.attr("d", "M16 16l2-2"),
    h.path.attr("d", "M18.5 18.5l2-2")
  )

export const SettingsIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.path.attr("d", "M4 7h7M15 7h5M4 17h4M12 17h8"),
    h.circle.attrs({ cx: "13", cy: "7", r: "2.2" }),
    h.circle.attrs({ cx: "10", cy: "17", r: "2.2" })
  )

export const PlusIcon = <M>(h: H<M>) => icon(h, "M12 5v14M5 12h14")
export const ArrowUpRightIcon = <M>(h: H<M>) => icon(h, "M7 17L17 7", "M8 7h9v9")
export const ArrowUpIcon = <M>(h: H<M>) => icon(h, "M12 19V5", "M6 11l6-6 6 6")
export const ArrowDownIcon = <M>(h: H<M>) => icon(h, "M12 5v14", "M6 13l6 6 6-6")
export const ChevronRightIcon = <M>(h: H<M>) => icon(h, "M9 6l6 6-6 6")
export const CheckIcon = <M>(h: H<M>) => icon(h, "M5 12.5l4.5 4.5L19 7")

export const CardIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.rect.attrs({ x: "3", y: "5", width: "18", height: "14", rx: "2.2" }),
    h.path.attr("d", "M3 10h18")
  )

export const MobileMoneyIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.rect.attrs({ x: "7", y: "3", width: "10", height: "18", rx: "2.4" }),
    h.path.attr("d", "M11 18h2")
  )

export const BankIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.path.attr("d", "M3 10l9-5 9 5"),
    h.path.attr("d", "M5 10v8M9.5 10v8M14.5 10v8M19 10v8"),
    h.path.attr("d", "M3 20h18")
  )

export const WalletIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.path.attr("d", "M4 7.5A2.5 2.5 0 0 1 6.5 5H18a2 2 0 0 1 2 2v11H6.5A2.5 2.5 0 0 1 4 15.5v-8z"),
    h.path.attr("d", "M16 12h2")
  )

export const ShieldIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.path.attr("d", "M12 3l7 3v5.2c0 4.4-3 7.6-7 9.8-4-2.2-7-5.4-7-9.8V6l7-3z"),
    h.path.attr("d", "M9 12l2 2 4-4")
  )

export const HelpIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.circle.attrs({ cx: "12", cy: "12", r: "8.4" }),
    h.path.attr("d", "M9.6 9.2a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.5v.5"),
    h.path.attr("d", "M12 17h.01")
  )

export const AlertIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.circle.attrs({ cx: "12", cy: "12", r: "8.4" }),
    h.path.attr("d", "M12 7.5v5"),
    h.path.attr("d", "M12 16.2h.01")
  )

export const ClockIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.circle.attrs({ cx: "12", cy: "12", r: "8.4" }),
    h.path.attr("d", "M12 7.5V12l3 2")
  )

export const ReplayIcon = <M>(h: H<M>) => icon(h, "M4 10a7 7 0 1 1 2 5", "M4 5v5h5")
export const LinkIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.path.attr("d", "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.4 1.4"),
    h.path.attr("d", "M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 1 0 11 18.7l1.4-1.4")
  )

export const SimulateIcon = <M>(h: H<M>) =>
  h.svg.class("icon").attrs(stroke).children(
    h.path.attr("d", "M4 18V6"),
    h.path.attr("d", "M4 18h16"),
    h.path.attr("d", "M7 15l4-5 3 3 4-6")
  )

export const ExternalIcon = <M>(h: H<M>) => icon(h, "M14 4h6v6", "M20 4l-9 9")
