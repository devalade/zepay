import { Command, Component, Head, Router, UiSchema } from "@effect/ui"
import { Html, HtmlHead, HtmlSubscription } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Timestamp } from "@zepay/domain"
import { Icon, IdChip } from "@zepay/ui"
import { Button as FluidButton } from "@zepay/ui/fluid/components/button"
import { AuthSession } from "#auth/Session"
import { ListConnectors } from "#queries/connectors"
import { GetPaymentCounts } from "#queries/payments"
import { GetProduct, ListProducts } from "#queries/products"
import { GetPayoutCounts } from "#queries/payouts"
import { GetRefundCounts } from "#queries/refunds"
import { GetSubscriptionCounts } from "#queries/subscriptions"
import { ListWebhookEndpoints } from "#queries/webhooks"
import { AccountMenu } from "./components/AccountMenu.ts"
import { CommandPalette, PaletteItem } from "./components/CommandPalette.ts"
import { navGroups, AppRoute, paymentsRoute, productsRoute, refundsRoute } from "./routes.ts"
import { ConnectorsPage } from "./pages/connectors/ConnectorsPage.ts"
import { DesignSystemPage } from "./pages/DesignSystemPage.ts"
import { ErrorsPage } from "./pages/errors/ErrorsPage.ts"
import { KeysPage } from "./pages/keys/KeysPage.ts"
import { Overview } from "./pages/Overview.ts"
import { ProductsPage } from "./pages/products/ProductsPage.ts"
import { PaymentPage } from "./pages/payments/PaymentPage.ts"
import { PaymentsPage } from "./pages/payments/PaymentsPage.ts"
import { PayoutsPage } from "./pages/payouts/PayoutsPage.ts"
import { RefundPage } from "./pages/refunds/RefundPage.ts"
import { RefundsPage } from "./pages/refunds/RefundsPage.ts"
import { ReconciliationPage } from "./pages/reconciliation/ReconciliationPage.ts"
import { RoutingPage } from "./pages/routing/RoutingPage.ts"
import { SettingsPage } from "./pages/Settings.ts"
import { SubscriptionPage } from "./pages/subscriptions/SubscriptionPage.ts"
import { SubscriptionsPage } from "./pages/subscriptions/SubscriptionsPage.ts"
import { WebhooksPage } from "./pages/webhooks/WebhooksPage.ts"

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ClickedSignOut: {},
  ToggledMenu: {},
  ClosedMenu: {},
  OpenedPalette: {},
  ClosedPalette: {},
  PickedPaletteItem: { item: PaletteItem }
})

// Signing out drops the key from session storage and reloads into the sign-in
// screen. It is silent: the reload is the only feedback the page needs.
export class SignOut extends Command.Service<SignOut>()("dashboard/SignOut") {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const session = yield* AuthSession
      return () => session.signOut()
    })
  )
}

const shortcutLabel = (): string =>
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/u.test(navigator.userAgent) ? "⌘K" : "Ctrl K"

const decodeTimestamp = Schema.decodeUnknownOption(Timestamp)

const titleOf = (route: AppRoute): string => {
  switch (route._tag) {
    case "Overview":
      return "Overview"
    case "Products":
    case "NewProduct":
    case "Product":
      return "Products"
    case "Payments":
      return "Payments"
    case "Payment":
      return "Payments"
    case "Subscriptions":
    case "Subscription":
      return "Subscriptions"
    case "Refunds":
      return "Refunds"
    case "Refund":
      return "Refunds"
    case "Payouts":
      return "Payouts"
    case "Reconciliation":
      return "Reconciliation"
    case "Connectors":
      return "Providers"
    case "Routing":
      return "Routing"
    case "Webhooks":
      return "Webhooks"
    case "Errors":
      return "Errors"
    case "Keys":
      return "API keys"
    case "Settings":
      return "Settings"
    case "DesignSystem":
      return "Design system"
    case "NotFound":
      return "Page not found"
  }
}

const Brand = <M>(h: Html.H<M>) =>
  h.a.class("brand").attr("href", AppRoute.print(AppRoute.Overview())).children(
    h.span.class("brand-mark").children(Icon(h, { name: "routing", size: 18 })),
    h.span.class("brand-name").children("Zepay")
  )

// The root holds the route, the drawer, the command palette and the items it
// opened recently, so a page never repeats its own title.
export const AppNoDeps = Html.component({
  name: "App",
  props: Schema.Struct({
    route: AppRoute,
    dataSource: Schema.String,
    demo: Schema.Boolean,
    mode: Schema.Literals(["test", "live"]),
    merchant: Schema.String,
    merchantId: Schema.String,
    country: Schema.String,
    keyHint: Schema.String,
    emailSession: Schema.Boolean
  }),
  model: Schema.Struct({
    route: AppRoute,
    menuOpen: Schema.Boolean,
    paletteOpen: Schema.Boolean,
    recent: Schema.Array(PaletteItem)
  }),
  message: AppMessage,
  queries: {
    paymentsCounts: {
      query: GetPaymentCounts,
      args: ({ model }) => {
        if (model.route._tag !== "Payments") {
          return undefined
        }
        const { connectorAccountId, currency, from, to } = model.route.search
        const createdAfter = from === undefined ? undefined : Option.getOrUndefined(decodeTimestamp(from))
        const createdBefore = to === undefined ? undefined : Option.getOrUndefined(decodeTimestamp(to))
        return {
          ...(currency === undefined ? undefined : { currency }),
          ...(connectorAccountId === undefined ? undefined : { connectorAccountId }),
          ...(createdAfter === undefined ? undefined : { createdAfter }),
          ...(createdBefore === undefined ? undefined : { createdBefore })
        }
      }
    },
    refundsCounts: {
      query: GetRefundCounts,
      args: ({ model }) => (model.route._tag === "Refunds" ? {} : undefined)
    },
    payoutsCounts: {
      query: GetPayoutCounts,
      args: ({ model }) => (model.route._tag === "Payouts" ? {} : undefined)
    },
    connectors: {
      query: ListConnectors,
      args: ({ model }) => (model.route._tag === "Connectors" ? {} : undefined)
    },
    subscriptionCounts: {
      query: GetSubscriptionCounts,
      args: ({ model }) => (model.route._tag === "Subscriptions" ? {} : undefined)
    },
    product: {
      query: GetProduct,
      args: ({ model }) => (model.route._tag === "Product" ? { id: model.route.params.id } : undefined)
    },
    products: {
      query: ListProducts,
      args: ({ model }) => (model.route._tag === "Products" ? { limit: 100 } : undefined)
    },
    endpoints: {
      query: ListWebhookEndpoints,
      args: ({ model }) => (model.route._tag === "Webhooks" ? { limit: 50 } : undefined)
    }
  }
}).make({
  init: ($) => ({ route: $.props.route, menuOpen: false, paletteOpen: false, recent: [] }),
  update: ($, message) =>
    AppMessage.match(message, {
      ChangedRoute: ({ route }) => $.evolve({ route, menuOpen: false }),
      ClickedSignOut: () => $.run(SignOut.make()),
      ToggledMenu: () => $.evolve({ menuOpen: (open) => !open }),
      ClosedMenu: () => $.evolve({ menuOpen: false }),
      OpenedPalette: () => $.evolve({ paletteOpen: true, menuOpen: false }),
      ClosedPalette: () => $.evolve({ paletteOpen: false }),
      PickedPaletteItem: ({ item }) => {
        const recent = [
          item,
          ...$.model.recent.filter(
            (candidate) =>
              candidate.kind !== item.kind ||
              candidate.title !== item.title ||
              candidate.id !== item.id
          )
        ].slice(0, 5)
        return $.evolve({ paletteOpen: false, recent }).run(
          Router.push(AppRoute, item.route).pipe(Command.asNoop)
        )
      }
    }),
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    !model.paletteOpen &&
      HtmlSubscription.shortcuts([
        { key: "k", mod: true, whileTyping: true, message: AppMessage.OpenedPalette() },
        { key: "/", message: AppMessage.OpenedPalette() }
      ])
  ],
  head: () => [Head.titleTemplate((title) => `${title} · Zepay`), HtmlHead.lang("en")],
  view: (h, model) => {
    const count = ((): number | undefined => {
      switch (model.route._tag) {
        case "Payments":
          return AsyncResult.isSuccess(h.queries.paymentsCounts)
            ? h.queries.paymentsCounts.value.all
            : undefined
        case "Products":
          return AsyncResult.isSuccess(h.queries.products)
            ? h.queries.products.value.data.length
            : undefined
        case "Refunds":
          return AsyncResult.isSuccess(h.queries.refundsCounts)
            ? h.queries.refundsCounts.value.all
            : undefined
        case "Payouts":
          return AsyncResult.isSuccess(h.queries.payoutsCounts)
            ? h.queries.payoutsCounts.value.all
            : undefined
        case "Connectors":
          return AsyncResult.isSuccess(h.queries.connectors)
            ? h.queries.connectors.value.data.length
            : undefined
        case "Subscriptions":
          return AsyncResult.isSuccess(h.queries.subscriptionCounts)
            ? h.queries.subscriptionCounts.value.all
            : undefined
        case "Webhooks":
          return AsyncResult.isSuccess(h.queries.endpoints)
            ? h.queries.endpoints.value.data.length
            : undefined
        default:
          return undefined
      }
    })()

    const title = (() => {
      switch (model.route._tag) {
        case "Payment":
          return h.div.class("topbar-title").children(
            h.a.class("topbar-title-link").attr("href", AppRoute.print(paymentsRoute)).children("Payments"),
            h.span.class("topbar-title-sep").children("/"),
            IdChip(h, { key: "topbar-payment", props: { value: model.route.params.id, href: "" } })
          )
        case "Refund":
          return h.div.class("topbar-title").children(
            h.a.class("topbar-title-link").attr("href", AppRoute.print(refundsRoute)).children("Refunds"),
            h.span.class("topbar-title-sep").children("/"),
            IdChip(h, { key: "topbar-refund", props: { value: model.route.params.id, href: "" } })
          )
        case "Subscription":
          return h.div.class("topbar-title").children(
            h.a
              .class("topbar-title-link")
              .attr("href", AppRoute.print(AppRoute.Subscriptions()))
              .children("Subscriptions"),
            h.span.class("topbar-title-sep").children("/"),
            IdChip(h, { key: "topbar-subscription", props: { value: model.route.params.id, href: "" } })
          )
        case "Product": {
          const product = AsyncResult.isSuccess(h.queries.product) ? h.queries.product.value : undefined
          return h.div.class("topbar-title").children(
            h.a.class("topbar-title-link").attr("href", AppRoute.print(productsRoute)).children("Products"),
            h.span.class("topbar-title-sep").children("/"),
            product === undefined
              ? IdChip(h, { key: "topbar-product", props: { value: model.route.params.id, href: "" } })
              : h.span.class("topbar-title-text").children(product.name)
          )
        }
        default:
          return h.div.class("topbar-title").children(
            h.span.class("topbar-title-text").children(titleOf(model.route)),
            count === undefined ? undefined : h.sup.class("topbar-count").children(String(count))
          )
      }
    })()

    return h.div.class("app-shell").children(
      h.a.class("skip").attr("href", "#main").children("Skip to content"),
      h.aside.class("sidebar", model.menuOpen && "open").attr("aria-label", "Console").children(
        Brand(h),
        h.nav.class("sidebar-nav").children(
          navGroups.map((group, index) =>
            h.div.key(group.title ?? `group-${index}`).class("nav-group").children(
              group.title === undefined
                ? undefined
                : h.p.class("sidebar-label").children(group.title),
              h.ul.class("nav").children(
                group.items.map((item) =>
                  h.li.key(item.label).children(
                    h.a
                      .class("nav-link", item.match === model.route._tag && "nav-current")
                      .attr("href", item.href)
                      .attr("aria-current", item.match === model.route._tag ? "page" : undefined)
                      .children(Icon(h, { name: item.icon, size: 18 }), h.span.children(item.label))
                  )
                )
              )
            )
          )
        ),
        h.div.class("sidebar-spacer"),
        AccountMenu(h, {
          key: "account",
          props: {
            merchant: h.props.merchant,
            merchantId: h.props.merchantId,
            country: h.props.country,
            mode: h.props.mode,
            demo: h.props.demo,
            keyHint: h.props.keyHint,
            emailSession: h.props.emailSession
          },
          onEmit: {
            RequestedSignOut: () => AppMessage.ClickedSignOut()
          }
        }),
        FluidButton(h, {
          children: Icon(h, { name: "close", size: 18 }),
          label: "Close menu",
          className: "menu-button sidebar-close",
          variant: "ghost",
          size: "icon",
          radius: "rounded",
          onPress: AppMessage.ClosedMenu()
        })
      ),
      h.button
        .class("drawer-backdrop", model.menuOpen && "open")
        .attr("type", "button")
        .attr("aria-label", "Close menu")
        .on("click", AppMessage.ClosedMenu()),
      h.div.class("main-column").children(
        h.header.class("topbar").children(
          FluidButton(h, {
            children: Icon(h, { name: "menu", size: 18 }),
            label: "Open menu",
            className: "menu-button",
            variant: "ghost",
            size: "icon",
            radius: "rounded",
            "aria-expanded": model.menuOpen,
            onPress: AppMessage.ToggledMenu()
          }),
          h.div.class("topbar-left").children(title),
          FluidButton(h, {
            children: [
              Icon(h, { name: "search", size: 16 }),
              h.span.class("topbar-search-label").children("Search"),
              h.kbd.class("topbar-search-key").children(shortcutLabel())
            ],
            label: "Search",
            className: "topbar-search",
            variant: "tertiary",
            size: "compact",
            radius: "rounded",
            "aria-haspopup": "dialog",
            "aria-expanded": model.paletteOpen,
            onPress: AppMessage.OpenedPalette()
          })
        ),
        h.main.class("content").attr("id", "main").children(
          AppRoute.match(model.route, {
            Overview: () =>
              Overview(h, {
                key: "Overview",
                props: {
                  merchant: h.props.merchant,
                  mode: h.props.mode,
                  demo: h.props.demo,
                  country: h.props.country
                }
              }),
            Products: (route) =>
              ProductsPage(h, {
                key: "Products",
                props: { route, sheet: Option.none(), creating: false }
              }),
            NewProduct: () =>
              ProductsPage(h, {
                key: "NewProduct",
                props: { route: productsRoute, sheet: Option.none(), creating: true }
              }),
            Product: (route) =>
              ProductsPage(h, {
                key: `Product-${route.params.id}`,
                props: {
                  route: AppRoute.Products({
                    search: route.search.tab === undefined ? {} : { tab: route.search.tab }
                  }),
                  sheet: Option.some(route.params.id),
                  creating: false
                }
              }),
            Payments: (route) => PaymentsPage(h, { key: "Payments", props: { route } }),
            Payment: (route) => PaymentPage(h, { key: route.params.id, props: { id: route.params.id } }),
            Subscriptions: (route) => SubscriptionsPage(h, { key: "Subscriptions", props: { route } }),
            Subscription: (route) =>
              SubscriptionPage(h, { key: route.params.id, props: { id: route.params.id } }),
            Refunds: (route) => RefundsPage(h, { key: "Refunds", props: { route } }),
            Refund: (route) => RefundPage(h, { key: route.params.id, props: { id: route.params.id } }),
            Payouts: (route) => PayoutsPage(h, { key: "Payouts", props: { route } }),
            Reconciliation: (route) =>
              ReconciliationPage(h, { key: "Reconciliation", props: { route } }),
            Connectors: () =>
              ConnectorsPage(h, { key: "Connectors", props: { mode: h.props.mode } }),
            Routing: () =>
              RoutingPage(h, {
                key: "Routing",
                props: { mode: h.props.mode, country: h.props.country }
              }),
            Webhooks: () => WebhooksPage(h, { key: "Webhooks" }),
            Errors: () => ErrorsPage(h, { key: "Errors" }),
            Keys: () => KeysPage(h, { key: "Keys" }),
            Settings: () =>
              SettingsPage(h, {
                key: "Settings",
                props: {
                  merchant: h.props.merchant,
                  demo: h.props.demo,
                  dataSource: h.props.dataSource
                }
              }),
            DesignSystem: () => DesignSystemPage(h, { key: "DesignSystem" }),
            NotFound: () =>
              h.section.class("page").children(
                h.p.class("footnote").children(
                  h.a.attr("href", AppRoute.print(AppRoute.Overview())).children("Back to overview")
                )
              )
          })
        )
      ),
      model.paletteOpen
        ? CommandPalette(h, {
            key: "palette",
            props: { recent: model.recent },
            onEmit: {
              PickedItem: ({ item }) => AppMessage.PickedPaletteItem({ item }),
              RequestedClose: () => AppMessage.ClosedPalette()
            }
          })
        : undefined
    )
  }
})

export const App = AppNoDeps.pipe(
  Component.provide([
    SignOut.layer,
    GetPaymentCounts.layer,
    GetPayoutCounts.layer,
    GetRefundCounts.layer,
    GetSubscriptionCounts.layer,
    GetProduct.layer,
    ListProducts.layer,
    ListConnectors.layer,
    ListWebhookEndpoints.layer
  ])
)
