import { Route } from "@effect/ui"
import { PaymentStatusGroup } from "@zepay/api-spec"
import {
  ConnectorAccountId,
  CurrencyCode,
  PaymentId,
  PaymentState,
  RefundId,
  RefundState
} from "@zepay/domain"
import { Schema } from "effect"

const PaymentFilter = {
  group: Schema.optional(PaymentStatusGroup),
  state: Schema.optional(PaymentState),
  currency: Schema.optional(CurrencyCode),
  connectorAccountId: Schema.optional(ConnectorAccountId),
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
  q: Schema.optional(Schema.String)
}

const RefundFilter = {
  state: Schema.optional(RefundState)
}

export const AppRoute = Route.union({
  Overview: Route.make("/"),
  Payments: Route.make("/payments", { search: PaymentFilter }),
  Payment: Route.make("/payments/:id", { params: { id: PaymentId } }),
  Refunds: Route.make("/refunds", { search: RefundFilter }),
  Refund: Route.make("/refunds/:id", { params: { id: RefundId } }),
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

export const PaymentsRoute = AppRoute.subset(["Payments"])

export type PaymentsRouteValue = typeof PaymentsRoute.Type

export const RefundsRoute = AppRoute.subset(["Refunds"])

export type RefundsRouteValue = typeof RefundsRoute.Type

export const overviewRoute = AppRoute.Overview()
export const paymentsRoute = AppRoute.Payments()
export const paymentRoute = (id: PaymentId) => AppRoute.Payment({ params: { id } })
export const refundsRoute = AppRoute.Refunds()
export const refundRoute = (id: RefundId) => AppRoute.Refund({ params: { id } })
export const connectorsRoute = AppRoute.Connectors()
export const routingRoute = AppRoute.Routing()
export const webhooksRoute = AppRoute.Webhooks()
export const errorsRoute = AppRoute.Errors()
export const keysRoute = AppRoute.Keys()
export const settingsRoute = AppRoute.Settings()
export const designSystemRoute = AppRoute.DesignSystem()

export const navItems = [
  { label: "Overview", href: AppRoute.print(overviewRoute), match: "Overview" },
  { label: "Payments", href: AppRoute.print(paymentsRoute), match: "Payments" },
  { label: "Refunds", href: AppRoute.print(refundsRoute), match: "Refunds" },
  { label: "Providers", href: AppRoute.print(connectorsRoute), match: "Connectors" },
  { label: "Routing", href: AppRoute.print(routingRoute), match: "Routing" },
  { label: "Webhooks", href: AppRoute.print(webhooksRoute), match: "Webhooks" },
  { label: "Errors", href: AppRoute.print(errorsRoute), match: "Errors" },
  { label: "API keys", href: AppRoute.print(keysRoute), match: "Keys" },
  { label: "Settings", href: AppRoute.print(settingsRoute), match: "Settings" }
] as const
