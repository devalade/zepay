import { Command, Component, Head, Router, UiSchema } from "@effect/ui"
import { Html, HtmlHead } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Timestamp } from "@zepay/domain"
import { Icon, IdChip, TextField } from "@zepay/ui"
import type { IconName } from "@zepay/ui"
import { AuthSession } from "#auth/Session"
import { ListConnectors } from "#queries/connectors"
import { GetPaymentCounts } from "#queries/payments"
import { GetRefundCounts } from "#queries/refunds"
import { ListWebhookEndpoints } from "#queries/webhooks"
import { AccountMenu } from "./components/AccountMenu.ts"
import { navItems, AppRoute, designSystemRoute, paymentsRoute, refundsRoute } from "./routes.ts"
import { ConnectorsPage } from "./pages/connectors/ConnectorsPage.ts"
import { DesignSystemPage } from "./pages/DesignSystemPage.ts"
import { ErrorsPage } from "./pages/errors/ErrorsPage.ts"
import { KeysPage } from "./pages/keys/KeysPage.ts"
import { Overview } from "./pages/Overview.ts"
import { PaymentPage } from "./pages/payments/PaymentPage.ts"
import { PaymentsPage } from "./pages/payments/PaymentsPage.ts"
import { RefundPage } from "./pages/refunds/RefundPage.ts"
import { RefundsPage } from "./pages/refunds/RefundsPage.ts"
import { RoutingPage } from "./pages/routing/RoutingPage.ts"
import { SettingsView } from "./pages/Settings.ts"
import { WebhooksPage } from "./pages/webhooks/WebhooksPage.ts"

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ClickedSignOut: {},
  ToggledMenu: {},
  ClosedMenu: {},
  UpdatedSearch: { value: Schema.String },
  SubmittedSearch: {}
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

type NavMatch = (typeof navItems)[number]["match"]

const navIcon = (match: NavMatch): IconName => {
  switch (match) {
    case "Overview":
      return "overview"
    case "Payments":
      return "payments"
    case "Refunds":
      return "refunds"
    case "Connectors":
      return "providers"
    case "Routing":
      return "routing"
    case "Webhooks":
      return "webhooks"
    case "Errors":
      return "errors"
    case "Keys":
      return "keys"
    case "Settings":
      return "settings"
  }
}

const decodeTimestamp = Schema.decodeUnknownOption(Timestamp)

const titleOf = (route: AppRoute): string => {
  switch (route._tag) {
    case "Overview":
      return "Overview"
    case "Payments":
      return "Payments"
    case "Payment":
      return "Payments"
    case "Refunds":
      return "Refunds"
    case "Refund":
      return "Refunds"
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

// The root holds the route, the drawer, the search draft and the counts the
// top bar shows, so a page never repeats its own title.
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
    keyHint: Schema.String
  }),
  model: Schema.Struct({ route: AppRoute, menuOpen: Schema.Boolean, search: Schema.String }),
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
    connectors: {
      query: ListConnectors,
      args: ({ model }) => (model.route._tag === "Connectors" ? {} : undefined)
    },
    endpoints: {
      query: ListWebhookEndpoints,
      args: ({ model }) => (model.route._tag === "Webhooks" ? { limit: 50 } : undefined)
    }
  }
}).make({
  init: ($) => ({ route: $.props.route, menuOpen: false, search: "" }),
  update: ($, message) =>
    AppMessage.match(message, {
      ChangedRoute: ({ route }) => $.set({ route, menuOpen: false, search: $.model.search }),
      ClickedSignOut: () => $.run(SignOut.make()),
      ToggledMenu: () => $.evolve({ menuOpen: (open) => !open }),
      ClosedMenu: () => $.evolve({ menuOpen: false }),
      UpdatedSearch: ({ value }) => $.evolve({ search: value }),
      SubmittedSearch: () => {
        const text = $.model.search.trim()
        return text === ""
          ? $.evolve({ search: "" })
          : $.evolve({ search: "", menuOpen: false }).run(
              Router.push(AppRoute, AppRoute.Payments({ search: { q: text } })).pipe(Command.asNoop)
            )
      }
    }),
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route }))
  ],
  head: () => [Head.titleTemplate((title) => `${title} · Zepay`), HtmlHead.lang("en")],
  view: (h, model) => {
    const count = ((): number | undefined => {
      switch (model.route._tag) {
        case "Payments": {
          if (!AsyncResult.isSuccess(h.queries.paymentsCounts)) {
            return undefined
          }
          const counts = h.queries.paymentsCounts.value
          switch (model.route.search.group) {
            case "succeeded":
              return counts.succeeded
            case "declined":
              return counts.declined
            case "failed":
              return counts.failed
            case "needs_action":
              return counts.needsAction
            case "canceled":
              return counts.canceled
            case undefined:
              return counts.all
          }
          return counts.all
        }
        case "Refunds": {
          if (!AsyncResult.isSuccess(h.queries.refundsCounts)) {
            return undefined
          }
          const counts = h.queries.refundsCounts.value
          switch (model.route.search.state) {
            case "succeeded":
              return counts.succeeded
            case "pending":
              return counts.pending
            case "failed":
              return counts.failed
            case undefined:
              return counts.all
          }
          return counts.all
        }
        case "Connectors":
          return AsyncResult.isSuccess(h.queries.connectors)
            ? h.queries.connectors.value.data.length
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
        h.p.class("sidebar-label").children("Workspace"),
        h.ul.class("nav").children(
          navItems.map((item) =>
            h.li.key(item.label).children(
              h.a
                .class("nav-link", item.match === model.route._tag && "nav-current")
                .attr("href", item.href)
                .attr("aria-current", item.match === model.route._tag ? "page" : undefined)
                .children(Icon(h, { name: navIcon(item.match), size: 18 }), h.span.children(item.label))
            )
          )
        ),
        h.div.class("sidebar-spacer"),
        h.div.class("sidebar-card").children(
          Icon(h, { name: "routing", size: 18 }),
          h.p.class("sidebar-card-title").children("Test your routing"),
          h.p.class("sidebar-card-hint").children("See which provider account takes a payment."),
          h.a
            .class("sidebar-card-link")
            .attr("href", AppRoute.print(AppRoute.Routing()))
            .children("Open simulator", Icon(h, { name: "arrowUpRight", size: 16 }))
        ),
        AccountMenu(h, {
          key: "account",
          props: {
            merchant: h.props.merchant,
            merchantId: h.props.merchantId,
            country: h.props.country,
            mode: h.props.mode,
            demo: h.props.demo,
            keyHint: h.props.keyHint
          },
          onEmit: {
            RequestedSignOut: () => AppMessage.ClickedSignOut()
          }
        }),
        h.a.class("sidebar-foot-link").attr("href", AppRoute.print(designSystemRoute)).children(
          Icon(h, { name: "settingsSliders", size: 16 }),
          "Design system"
        ),
        h.button
          .class("menu-button sidebar-close")
          .attr("type", "button")
          .attr("aria-label", "Close menu")
          .on("click", AppMessage.ClosedMenu())
          .children(Icon(h, { name: "close", size: 18 }))
      ),
      h.button
        .class("drawer-backdrop", model.menuOpen && "open")
        .attr("type", "button")
        .attr("aria-label", "Close menu")
        .on("click", AppMessage.ClosedMenu()),
      h.div.class("main-column").children(
        h.header.class("topbar").children(
          h.button
            .class("menu-button")
            .attr("type", "button")
            .attr("aria-label", "Open menu")
            .attr("aria-expanded", String(model.menuOpen))
            .on("click", AppMessage.ToggledMenu())
            .children(Icon(h, { name: "menu", size: 18 })),
          h.div.class("topbar-left").children(title),
          h.form
            .class("topbar-search")
            .attr("role", "search")
            .on("submit", AppMessage.SubmittedSearch())
            .children(
              TextField(h, {
                name: "search",
                label: "Search payments",
                value: model.search,
                placeholder: "Search",
                icon: "search",
                hideLabel: true,
                size: "sm",
                onInput: (value) => AppMessage.UpdatedSearch({ value })
              })
            )
        ),
        h.main.class("content").attr("id", "main").children(
          AppRoute.match(model.route, {
            Overview: () =>
              Overview(h, {
                key: "Overview",
                props: { merchant: h.props.merchant, mode: h.props.mode, demo: h.props.demo }
              }),
            Payments: (route) => PaymentsPage(h, { key: "Payments", props: { route } }),
            Payment: (route) => PaymentPage(h, { key: route.params.id, props: { id: route.params.id } }),
            Refunds: (route) => RefundsPage(h, { key: "Refunds", props: { route } }),
            Refund: (route) => RefundPage(h, { key: route.params.id, props: { id: route.params.id } }),
            Connectors: () => ConnectorsPage(h, { key: "Connectors" }),
            Routing: () => RoutingPage(h, { key: "Routing" }),
            Webhooks: () => WebhooksPage(h, { key: "Webhooks" }),
            Errors: () => ErrorsPage(h, { key: "Errors" }),
            Keys: () => KeysPage(h, { key: "Keys" }),
            Settings: () =>
              SettingsView(h, {
                merchant: h.props.merchant,
                mode: h.props.mode,
                demo: h.props.demo,
                dataSource: h.props.dataSource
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
      )
    )
  }
})

export const App = AppNoDeps.pipe(
  Component.provide([
    SignOut.layer,
    GetPaymentCounts.layer,
    GetRefundCounts.layer,
    ListConnectors.layer,
    ListWebhookEndpoints.layer
  ])
)
