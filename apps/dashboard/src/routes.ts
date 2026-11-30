import { Route } from "@effect/ui"
import { PaymentStatusGroup } from "@zepay/api-spec"
import type { IconName } from "@zepay/ui"
import {
  ConnectorAccountId,
  CurrencyCode,
  MismatchKind,
  MismatchState,
  PaymentId,
  PayoutState,
  ProductId,
  ReconciliationRunId,
  RefundId,
  RefundState,
  SubscriptionId
} from "@zepay/domain"
import { Schema } from "effect"

const PaymentFilter = {
  group: Schema.optional(PaymentStatusGroup),
  currency: Schema.optional(CurrencyCode),
  connectorAccountId: Schema.optional(ConnectorAccountId),
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String)
}

const RefundFilter = {
  state: Schema.optional(RefundState)
}

const PayoutFilter = {
  state: Schema.optional(PayoutState)
}

const ReconciliationFilter = {
  state: Schema.optional(MismatchState),
  run: Schema.optional(ReconciliationRunId),
  kind: Schema.optional(MismatchKind)
}

const ProductTab = {
  tab: Schema.optional(Schema.Literals(["active", "archived"]))
}

export const AppRoute = Route.union({
  Overview: Route.make("/"),
  Products: Route.make("/products", { search: ProductTab }),
  NewProduct: Route.make("/products/new", { search: ProductTab }),
  Product: Route.make("/products/:id", { params: { id: ProductId }, search: ProductTab }),
  Payments: Route.make("/payments", { search: PaymentFilter }),
  Payment: Route.make("/payments/:id", { params: { id: PaymentId } }),
  Subscriptions: Route.make("/subscriptions", {
    search: { tab: Schema.optional(Schema.Literals(["active", "past_due", "canceling", "ended"])) }
  }),
  Subscription: Route.make("/subscriptions/:id", { params: { id: SubscriptionId } }),
  Refunds: Route.make("/refunds", { search: RefundFilter }),
  Refund: Route.make("/refunds/:id", { params: { id: RefundId } }),
  Payouts: Route.make("/payouts", { search: PayoutFilter }),
  Reconciliation: Route.make("/reconciliation", { search: ReconciliationFilter }),
  Connectors: Route.make("/connectors"),
  Routing: Route.make("/routing"),
  Webhooks: Route.make("/webhooks"),
  Errors: Route.make("/errors"),
  Keys: Route.make("/keys"),
  Settings: Route.make("/settings"),
  DesignSystem: Route.make("/design-system"),
  NotFound: Route.make("/*")
})

export type AppRoute = typeof AppRoute.Type

export const ProductsRoute = AppRoute.subset(["Products"])

export const SubscriptionsRoute = AppRoute.subset(["Subscriptions"])

export type SubscriptionsRouteValue = typeof SubscriptionsRoute.Type

export type ProductsRouteValue = typeof ProductsRoute.Type

export type ProductTab = "active" | "archived"

export const PaymentsRoute = AppRoute.subset(["Payments"])

export type PaymentsRouteValue = typeof PaymentsRoute.Type

export const RefundsRoute = AppRoute.subset(["Refunds"])

export type RefundsRouteValue = typeof RefundsRoute.Type

export const PayoutsRoute = AppRoute.subset(["Payouts"])

export type PayoutsRouteValue = typeof PayoutsRoute.Type

export const ReconciliationRoute = AppRoute.subset(["Reconciliation"])

export type ReconciliationRouteValue = typeof ReconciliationRoute.Type

export const overviewRoute = AppRoute.Overview()
export const productsRoute = AppRoute.Products()
export const newProductRoute = (tab?: ProductTab) =>
  tab === undefined ? AppRoute.NewProduct() : AppRoute.NewProduct({ search: { tab } })
export const productRoute = (id: ProductId, tab?: ProductTab) =>
  tab === undefined
    ? AppRoute.Product({ params: { id } })
    : AppRoute.Product({ params: { id }, search: { tab } })
export const paymentsRoute = AppRoute.Payments()
export const paymentRoute = (id: PaymentId) => AppRoute.Payment({ params: { id } })
export const subscriptionsRoute = AppRoute.Subscriptions()
export const subscriptionRoute = (id: SubscriptionId) => AppRoute.Subscription({ params: { id } })
export const refundsRoute = AppRoute.Refunds()
export const refundRoute = (id: RefundId) => AppRoute.Refund({ params: { id } })
export const payoutsRoute = AppRoute.Payouts()
export const reconciliationRoute = AppRoute.Reconciliation()
export const connectorsRoute = AppRoute.Connectors()
export const routingRoute = AppRoute.Routing()
export const webhooksRoute = AppRoute.Webhooks()
export const errorsRoute = AppRoute.Errors()
export const keysRoute = AppRoute.Keys()
export const settingsRoute = AppRoute.Settings()
export const designSystemRoute = AppRoute.DesignSystem()

interface NavItem {
  readonly label: string
  readonly href: string
  readonly match: string
  readonly icon: IconName
  readonly route: AppRoute
}

interface NavGroup {
  readonly title: string | undefined
  readonly items: ReadonlyArray<NavItem>
}

// The one list of console pages: the rail draws it grouped, and the palette
// searches it flat.
export const navGroups: ReadonlyArray<NavGroup> = [
  {
    title: undefined,
    items: [
      { label: "Overview", href: AppRoute.print(overviewRoute), match: "Overview", icon: "overview", route: overviewRoute }
    ]
  },
  {
    title: "Sell",
    items: [
      { label: "Products", href: AppRoute.print(productsRoute), match: "Products", icon: "money", route: productsRoute },
      { label: "Subscriptions", href: AppRoute.print(subscriptionsRoute), match: "Subscriptions", icon: "calendar", route: subscriptionsRoute }
    ]
  },
  {
    title: "Payments",
    items: [
      { label: "Payments", href: AppRoute.print(paymentsRoute), match: "Payments", icon: "payments", route: paymentsRoute },
      { label: "Refunds", href: AppRoute.print(refundsRoute), match: "Refunds", icon: "refunds", route: refundsRoute },
      { label: "Payouts", href: AppRoute.print(payoutsRoute), match: "Payouts", icon: "money", route: payoutsRoute }
    ]
  },
  {
    title: "Operations",
    items: [
      { label: "Reconciliation", href: AppRoute.print(reconciliationRoute), match: "Reconciliation", icon: "checkCircle", route: reconciliationRoute },
      { label: "Routing", href: AppRoute.print(routingRoute), match: "Routing", icon: "routing", route: routingRoute },
      { label: "Providers", href: AppRoute.print(connectorsRoute), match: "Connectors", icon: "providers", route: connectorsRoute }
    ]
  },
  {
    title: "Developers",
    items: [
      { label: "Webhooks", href: AppRoute.print(webhooksRoute), match: "Webhooks", icon: "webhooks", route: webhooksRoute },
      { label: "Errors", href: AppRoute.print(errorsRoute), match: "Errors", icon: "errors", route: errorsRoute },
      { label: "API keys", href: AppRoute.print(keysRoute), match: "Keys", icon: "keys", route: keysRoute }
    ]
  },
  {
    title: undefined,
    items: [
      { label: "Settings", href: AppRoute.print(settingsRoute), match: "Settings", icon: "settings", route: settingsRoute }
    ]
  }
]

export const navItems: ReadonlyArray<NavItem> = navGroups.flatMap((group) => group.items)
