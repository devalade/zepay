import { cn } from "cn"
import type { QueryClient } from "@tanstack/react-query"
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  HeadContent,
  Link,
  redirect,
  retainSearchParams
} from "@tanstack/react-router"
import type { RouterHistory } from "@tanstack/react-router"
import { PaymentMethodFilter, PaymentMethodKind, PaymentStatusGroup } from "@zepay/api-spec"
import { ConnectorAccountId, CurrencyCode, PaymentId, RefundId, SubscriptionState, PayoutId } from "@zepay/domain"
import { Schema } from "effect"
import { Headline } from "@zepay/kit/parts/headline"
import { buttonVariants } from "@zepay/kit/ui/button"
import { CodeCheckProvider } from "#parts/code-check.tsx"
import { run } from "#data/client.ts"
import type { Session } from "#data/session.ts"
import { Errors } from "#pages/developers/Errors.tsx"
import { Keys } from "#pages/developers/Keys.tsx"
import { Webhooks } from "#pages/developers/Webhooks.tsx"
import { Home } from "#pages/home/Home.tsx"
import type { PaymentsSearch } from "#pages/payments/filters.ts"
import { Payments } from "#pages/payments/Payments.tsx"
import { Products } from "#pages/products/Products.tsx"
import { Payouts } from "#pages/payouts/Payouts.tsx"
import type { PayoutsSearch } from "#pages/payouts/Payouts.tsx"
import { Providers } from "#pages/providers/Providers.tsx"
import type { ProvidersSearch } from "#pages/providers/Providers.tsx"
import { Reconciliation } from "#pages/reconciliation/Reconciliation.tsx"
import type { ReconciliationSearch } from "#pages/reconciliation/Reconciliation.tsx"
import { Routing } from "#pages/routing/Routing.tsx"
import type { RoutingSearch } from "#pages/routing/Routing.tsx"
import { Settings } from "#pages/settings/Settings.tsx"
import { Subscriptions } from "#pages/subscriptions/Subscriptions.tsx"
import type { SubscriptionsSearch } from "#pages/subscriptions/Subscriptions.tsx"
import { day, known, parseSearch, printSearch, text } from "./search.ts"
import type { Address } from "./search.ts"
import { Shell } from "./Shell.tsx"

export interface Context {
  readonly session: Session
  readonly queries: QueryClient
}

const title = (name: string) => () => ({ meta: [{ title: `${name} · Zepay` }] })

const NotFound = () => (
  <Headline lead="Page not found." rest="The address may be old or mistyped.">
    <Link to="/" className={cn(buttonVariants({ variant: "outline" }))}>
      Go to Home
    </Link>
  </Headline>
)

const root = createRootRouteWithContext<Context>()({
  validateSearch: (search: Address): { readonly mock?: string } =>
    search.mock === undefined ? {} : { mock: search.mock === "new" ? "new" : "1" },
  // The demo stays the demo on every link inside it.
  search: { middlewares: [retainSearchParams(["mock"])] },
  component: () => (
    <>
      <HeadContent />
      <CodeCheckProvider>
        <Shell />
      </CodeCheckProvider>
    </>
  ),
  notFoundComponent: NotFound
})

const home = createRoute({ getParentRoute: () => root, path: "/", head: title("Home"), component: Home })

const groupOf = known(PaymentStatusGroup)
const methodOf = known(PaymentMethodFilter)
const currencyOf = known(CurrencyCode)
const accountOf = known(ConnectorAccountId)
const paymentIdOf = known(PaymentId)
const refundIdOf = known(RefundId)

const payments = createRoute({
  getParentRoute: () => root,
  path: "/payments",
  head: title("Payments"),
  validateSearch: (search: Address): PaymentsSearch => ({
    group: groupOf(search.group),
    q: text(search.q),
    method: methodOf(search.method),
    currency: currencyOf(search.currency),
    account: accountOf(search.account),
    from: day(search.from),
    to: day(search.to)
  }),
  component: Payments
})

const payment = createRoute({
  getParentRoute: () => payments,
  path: "$id",
  params: { parse: ({ id }) => ({ id: paymentIdOf(id) }), stringify: ({ id }) => ({ id: id ?? "" }) }
})

const products = createRoute({ getParentRoute: () => root, path: "/products", head: title("Products"), component: Products })
const newProduct = createRoute({ getParentRoute: () => products, path: "new" })
const product = createRoute({ getParentRoute: () => products, path: "$id" })
const stateOf = known(SubscriptionState)

const subscriptions = createRoute({
  getParentRoute: () => root,
  path: "/subscriptions",
  head: title("Subscriptions"),
  validateSearch: (search: Address): SubscriptionsSearch => ({ state: stateOf(search.state), q: text(search.q) }),
  component: Subscriptions
})

const subscription = createRoute({ getParentRoute: () => subscriptions, path: "$id" })

const payoutIdOf = known(PayoutId)
const payoutShowOf = known(Schema.Literals(["moving", "arrived", "failed"]))

const payouts = createRoute({
  getParentRoute: () => root,
  path: "/payouts",
  head: title("Payouts"),
  validateSearch: (search: Address): PayoutsSearch => ({ show: payoutShowOf(search.show), q: text(search.q), again: payoutIdOf(search.again) }),
  component: Payouts
})

const newPayout = createRoute({ getParentRoute: () => payouts, path: "new" })
const payout = createRoute({ getParentRoute: () => payouts, path: "$id" })

const reconciliationViewOf = known(Schema.Literals(["settled", "days"]))

const reconciliation = createRoute({
  getParentRoute: () => root,
  path: "/payouts/reconciliation",
  head: title("Reconciliation"),
  validateSearch: (search: Address): ReconciliationSearch => ({ view: reconciliationViewOf(search.view) }),
  component: Reconciliation
})

const difference = createRoute({ getParentRoute: () => reconciliation, path: "$id" })

const providers = createRoute({
  getParentRoute: () => root,
  path: "/providers",
  head: title("Providers"),
  validateSearch: (search: Address): ProvidersSearch => ({ kind: text(search.kind) }),
  component: Providers
})

const newProvider = createRoute({ getParentRoute: () => providers, path: "new" })
const provider = createRoute({ getParentRoute: () => providers, path: "$id" })

const paidWithOf = known(PaymentMethodKind)

const routing = createRoute({
  getParentRoute: () => root,
  path: "/providers/routing",
  head: title("Routing"),
  validateSearch: (search: Address): RoutingSearch => ({ paidWith: paidWithOf(search.paidWith), currency: currencyOf(search.currency), country: text(search.country) }),
  component: Routing
})

const developers = createRoute({ getParentRoute: () => root, path: "/developers", head: title("Developers"), component: Keys })
const webhooks = createRoute({ getParentRoute: () => root, path: "/developers/webhooks", head: title("Webhooks"), component: Webhooks })
const newEndpoint = createRoute({ getParentRoute: () => webhooks, path: "new" })
const endpoint = createRoute({ getParentRoute: () => webhooks, path: "$id" })
const errors = createRoute({ getParentRoute: () => root, path: "/developers/errors", head: title("Errors"), component: Errors })
const settings = createRoute({ getParentRoute: () => root, path: "/settings", head: title("Settings"), component: Settings })

// Addresses from before the pages moved. Links in emails, docs and errors still use them.
const moved = (path: string, to: string) =>
  createRoute({ getParentRoute: () => root, path, beforeLoad: () => redirect({ to, hash: true, replace: true, throw: true }) })

const refunds = createRoute({
  getParentRoute: () => root,
  path: "/refunds",
  beforeLoad: () => redirect({ to: "/payments", search: { group: "refunded" }, replace: true, throw: true })
})

const refund = createRoute({
  getParentRoute: () => root,
  path: "/refunds/$id",
  beforeLoad: async ({ params, context }) => {
    const id = refundIdOf(params.id)
    const found = id === undefined ? undefined : await run(context.session.client.refunds.get(id)).catch(() => undefined)
    return found === undefined
      ? redirect({ to: "/payments", search: { group: "refunded" }, replace: true, throw: true })
      : redirect({ to: "/payments/$id", params: { id: found.intentId }, replace: true, throw: true })
  }
})

const tree = root.addChildren([
  home,
  payments.addChildren([payment]),
  products.addChildren([newProduct, product]),
  subscriptions.addChildren([subscription]),
  payouts.addChildren([newPayout, payout]),
  reconciliation.addChildren([difference]),
  providers.addChildren([newProvider, provider]),
  routing,
  developers,
  webhooks.addChildren([newEndpoint, endpoint]),
  errors,
  settings,
  refunds,
  refund,
  moved("/reconciliation", "/payouts/reconciliation"),
  moved("/connectors", "/providers"),
  moved("/routing", "/providers/routing"),
  moved("/webhooks", "/developers/webhooks"),
  moved("/errors", "/developers/errors"),
  moved("/docs/errors", "/developers/errors"),
  moved("/keys", "/developers")
])

export const makeRouter = (context: Context, history?: RouterHistory) =>
  createRouter({
    routeTree: tree,
    context,
    parseSearch,
    stringifySearch: printSearch,
    defaultPreload: "intent",
    scrollRestoration: true,
    ...(history === undefined ? undefined : { history })
  })

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof makeRouter>
  }
}

