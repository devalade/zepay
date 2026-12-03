import type { Html } from "@effect/ui/html"

const phosphor = {
  overview: "squares-four",
  payments: "credit-card",
  refunds: "arrow-counter-clockwise",
  providers: "cloud",
  routing: "shuffle",
  webhooks: "webhooks-logo",
  errors: "warning-circle",
  keys: "key",
  settings: "gear",
  settingsSliders: "sliders-horizontal",
  search: "magnifying-glass",
  searchOff: "magnifying-glass-minus",
  menu: "list",
  close: "x",
  plus: "plus",
  arrowUpRight: "arrow-up-right",
  arrowUp: "arrow-up",
  arrowDown: "arrow-down",
  arrowLeft: "arrow-left",
  arrowRight: "arrow-right",
  chevronDown: "caret-down",
  check: "check",
  checkCircle: "check-circle",
  card: "credit-card",
  mobile: "device-mobile",
  bank: "bank",
  wallet: "wallet",
  shield: "shield",
  help: "question",
  alert: "warning",
  alertDiamond: "warning-diamond",
  info: "info",
  clock: "clock",
  reload: "arrows-clockwise",
  link: "link",
  external: "arrow-square-out",
  chart: "chart-line-up",
  calendar: "calendar-blank",
  filter: "funnel",
  trash: "trash",
  eye: "eye",
  eyeOff: "eye-slash",
  copy: "copy",
  more: "dots-three",
  percent: "percent",
  user: "user-circle",
  mail: "envelope",
  globe: "globe",
  money: "money-wavy",
  image: "image",
  coins: "coins",
  banknote: "money",
  receipt: "receipt",
  cpu: "cpu",
  server: "database",
  spark: "sparkle",
  tradeUp: "trend-up",
  tradeDown: "trend-down",
  time: "clock-clockwise",
  lock: "lock",
  logout: "sign-out",
  activity: "activity",
  spinner: "circle-notch"
} as const satisfies Record<string, string>

export type IconName = keyof typeof phosphor

export const isIconName = (value: string): value is IconName => Object.hasOwn(phosphor, value)

/** The icon a stored name points at, or nothing when the name is unknown. */
export const iconNamed = (value: string): IconName | undefined => (isIconName(value) ? value : undefined)

export interface IconOptions {
  readonly name: IconName
  readonly size?: 16 | 18 | 20
  readonly label?: string
  readonly className?: string
}

/** Renders a Phosphor glyph. The font stylesheet is imported by each app entry. */
export const Icon = <M>(h: Html.H<M>, options: IconOptions) => {
  const size = options.size ?? 18
  return h.span
    .class("icon", `icon-${size}`, `ph`, `ph-${phosphor[options.name]}`, options.className)
    .style({ fontSize: `${String(size)}px` })
    .attr("role", options.label === undefined ? "presentation" : "img")
    .attr("aria-hidden", options.label === undefined ? "true" : undefined)
    .attr("aria-label", options.label)
}
