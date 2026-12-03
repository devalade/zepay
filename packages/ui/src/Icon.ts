import {
  Activity01Icon,
  Add01Icon,
  Alert02Icon,
  AlertCircleIcon,
  AlertDiamondIcon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowReloadHorizontalIcon,
  ArrowRight01Icon,
  ArrowTurnBackwardIcon,
  ArrowUp01Icon,
  ArrowUpRight01Icon,
  BankIcon,
  BanknoteIcon,
  Calendar03Icon,
  Cancel01Icon,
  ChartLineData01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  CloudServerIcon,
  Coins01Icon,
  Copy01Icon,
  CreditCardIcon,
  CpuIcon,
  DashboardSquare01Icon,
  Delete02Icon,
  EyeOffIcon,
  File01Icon,
  FilterHorizontalIcon,
  Globe02Icon,
  HelpCircleIcon,
  Image01Icon,
  InformationCircleIcon,
  Key01Icon,
  Link01Icon,
  LinkSquare02Icon,
  Loading03Icon,
  LockKeyIcon,
  Logout01Icon,
  Mail01Icon,
  Menu01Icon,
  MoneyBag02Icon,
  MoreHorizontalIcon,
  PercentIcon,
  Route02Icon,
  Search01Icon,
  SearchRemoveIcon,
  ServerStack01Icon,
  Settings01Icon,
  Shield01Icon,
  SlidersHorizontalIcon,
  SmartPhone01Icon,
  SparklesIcon,
  Tick02Icon,
  Time04Icon,
  TradeDownIcon,
  TradeUpIcon,
  UserCircleIcon,
  ViewIcon,
  Wallet01Icon,
  WebhookIcon
} from "@hugeicons/core-free-icons"
import type { Html } from "@effect/ui/html"

type Shape = readonly [string, Readonly<Record<string, string | number>>]

const icons = {
  overview: DashboardSquare01Icon,
  payments: CreditCardIcon,
  refunds: ArrowTurnBackwardIcon,
  providers: CloudServerIcon,
  routing: Route02Icon,
  webhooks: WebhookIcon,
  errors: AlertCircleIcon,
  keys: Key01Icon,
  settings: Settings01Icon,
  settingsSliders: SlidersHorizontalIcon,
  search: Search01Icon,
  searchOff: SearchRemoveIcon,
  menu: Menu01Icon,
  close: Cancel01Icon,
  plus: Add01Icon,
  arrowUpRight: ArrowUpRight01Icon,
  arrowUp: ArrowUp01Icon,
  arrowDown: ArrowDown01Icon,
  arrowLeft: ArrowLeft01Icon,
  arrowRight: ArrowRight01Icon,
  chevronDown: ArrowDown01Icon,
  check: Tick02Icon,
  checkCircle: CheckmarkCircle02Icon,
  card: CreditCardIcon,
  mobile: SmartPhone01Icon,
  bank: BankIcon,
  wallet: Wallet01Icon,
  shield: Shield01Icon,
  help: HelpCircleIcon,
  alert: Alert02Icon,
  alertDiamond: AlertDiamondIcon,
  info: InformationCircleIcon,
  clock: Clock01Icon,
  reload: ArrowReloadHorizontalIcon,
  link: Link01Icon,
  external: LinkSquare02Icon,
  chart: ChartLineData01Icon,
  calendar: Calendar03Icon,
  filter: FilterHorizontalIcon,
  trash: Delete02Icon,
  eye: ViewIcon,
  eyeOff: EyeOffIcon,
  copy: Copy01Icon,
  more: MoreHorizontalIcon,
  percent: PercentIcon,
  user: UserCircleIcon,
  mail: Mail01Icon,
  globe: Globe02Icon,
  money: MoneyBag02Icon,
  image: Image01Icon,
  coins: Coins01Icon,
  banknote: BanknoteIcon,
  receipt: File01Icon,
  cpu: CpuIcon,
  server: ServerStack01Icon,
  spark: SparklesIcon,
  tradeUp: TradeUpIcon,
  tradeDown: TradeDownIcon,
  time: Time04Icon,
  lock: LockKeyIcon,
  logout: Logout01Icon,
  activity: Activity01Icon,
  spinner: Loading03Icon
} satisfies Record<string, ReadonlyArray<Shape>>

export type IconName = keyof typeof icons

export const isIconName = (value: string): value is IconName => Object.hasOwn(icons, value)

/** The icon a stored name points at, or nothing when the name is unknown. */
export const iconNamed = (value: string): IconName | undefined => (isIconName(value) ? value : undefined)

const asString = (value: string | number | undefined): string => (value === undefined ? "" : String(value))

export interface IconOptions {
  readonly name: IconName
  readonly size?: 16 | 18 | 20
  readonly label?: string
  readonly className?: string
}

/** Renders Hugeicons icon data as an inline SVG: 1.5 stroke, currentColor. */
export const Icon = <M>(h: Html.H<M>, options: IconOptions) => {
  const size = options.size ?? 18
  return h.svg
    .class("icon", `icon-${size}`, options.className)
    .attrs({
      viewBox: "0 0 24 24",
      width: String(size),
      height: String(size),
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.5",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      role: options.label === undefined ? "presentation" : "img",
      "aria-hidden": options.label === undefined ? "true" : undefined,
      "aria-label": options.label
    })
    .children(
      icons[options.name].map(([tag, attributes]) => {
        switch (tag) {
          case "path":
            return h.path.attr("d", asString(attributes.d))
          case "circle":
            return h.circle.attrs({
              cx: asString(attributes.cx),
              cy: asString(attributes.cy),
              r: asString(attributes.r)
            })
          default:
            return undefined
        }
      })
    )
}
