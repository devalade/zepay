import { Command, Component, Head, Router, UiSchema } from "@effect/ui"
import { Html, HtmlHead } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { AuthSession } from "#auth/Session"
import { Button, Icon, TextField } from "@zepay/ui"
import type { IconName } from "@zepay/ui"
import { KeyValue } from "@zepay/ui"
import { navItems, AppRoute, designSystemRoute } from "./routes.ts"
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

const initialsOf = (name: string): string => {
  const words = name
    .split(/\s+/u)
    .map((word) => word.replaceAll(/[^\p{L}\p{N}]/gu, ""))
    .filter((word) => word.length > 1 && word.toLowerCase() !== "of" && word.toLowerCase() !== "and")
  const first = words[0]?.[0] ?? "Z"
  const second = words[1]?.[0] ?? ""
  return `${first}${second}`.toUpperCase()
}

const Brand = <M>(h: Html.H<M>, options: { readonly compact?: boolean }) =>
  h.a.class("brand").attr("href", AppRoute.print(AppRoute.Overview())).children(
    h.span.class("brand-mark").children(Icon(h, { name: "routing", size: 18 })),
    options.compact === true ? undefined : h.span.class("brand-name").children("Zepay")
  )

// The root holds the route, the drawer and the search draft. Every page
// provides its own domain Layers; the entry module provides the data source
// above this one.
export const AppNoDeps = Html.component({
  name: "App",
  props: Schema.Struct({
    route: AppRoute,
    dataSource: Schema.String,
    demo: Schema.Boolean,
    mode: Schema.Literals(["test", "live"]),
    merchant: Schema.String
  }),
  model: Schema.Struct({ route: AppRoute, menuOpen: Schema.Boolean, search: Schema.String }),
  message: AppMessage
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
    const modeLabel = h.props.demo ? "Test mode · demo" : h.props.mode === "live" ? "Live mode" : "Test mode"
    const initials = initialsOf(h.props.merchant)

    return h.div.class("app-shell").children(
      h.a.class("skip").attr("href", "#main").children("Skip to content"),
      h.aside.class("sidebar", model.menuOpen && "open").attr("aria-label", "Console").children(
        Brand(h, {}),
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
          h.p.class("sidebar-card-title").children("Run a routing simulation"),
          h.p.class("sidebar-card-hint").children("Replay a payment across your provider accounts."),
          h.a
            .class("sidebar-card-link")
            .attr("href", AppRoute.print(AppRoute.Routing()))
            .children("Open simulator", Icon(h, { name: "arrowUpRight", size: 16 }))
        ),
        Button(h, { label: "Sign out", variant: "ghost", icon: "logout" })
          .class("sidebar-signout")
          .on("click", AppMessage.ClickedSignOut()),
        h.a.class("sidebar-foot-link").attr("href", AppRoute.print(designSystemRoute)).children(
          Icon(h, { name: "settingsSliders", size: 16 }),
          "Design system"
        ),
        h.p.class("sidebar-foot").children(
          h.props.demo ? "Demo data · this tab" : h.props.mode === "live" ? "Live keys · this tab" : "Test keys · this tab"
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
          h.div.class("topbar-left").children(
            h.button
              .class("menu-button")
              .attr("type", "button")
              .attr("aria-label", "Open menu")
              .attr("aria-expanded", String(model.menuOpen))
              .on("click", AppMessage.ToggledMenu())
              .children(Icon(h, { name: "menu", size: 18 })),
            h.div.class("topbar-brand").children(Brand(h, {}))
          ),
          h.form
            .class("topbar-search")
            .attr("role", "search")
            .on("submit", AppMessage.SubmittedSearch())
            .children(
              TextField(h, {
                name: "search",
                label: "Search payments",
                value: model.search,
                placeholder: "Search by id, email, amount…",
                icon: "search",
                hideLabel: true,
                size: "sm",
                onInput: (value) => AppMessage.UpdatedSearch({ value })
              })
            ),
          h.div.class("topbar-right").children(
            h.span
              .class("mode-badge", h.props.demo && "demo", !h.props.demo && h.props.mode === "live" && "live")
              .attr("title", modeLabel)
              .children(h.span.class("dot"), modeLabel),
            h.div.class("merchant-menu").children(
              h.span.class("avatar").attr("aria-hidden", "true").children(initials),
              h.span.class("merchant-name").children(h.props.merchant),
              Button(h, {
                label: "Sign out",
                variant: "ghost",
                size: "sm"
              }).class("topbar-signout").on("click", AppMessage.ClickedSignOut())
            )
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
            Refunds: () => RefundsPage(h, { key: "Refunds" }),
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
                dataSource: h.props.dataSource,
                actions: Button(h, { label: "Sign out", variant: "danger" }).on(
                  "click",
                  AppMessage.ClickedSignOut()
                )
              }),
            DesignSystem: () => DesignSystemPage(h, { key: "DesignSystem" }),
            NotFound: () =>
              h.section.class("page").children(
                h.div.class("ds-page-head").children(
                  h.h1.class("ds-page-title").children("Page not found"),
                  h.span.class("ds-page-subtitle").children("That URL is not a console page.")
                ),
                KeyValue(h, [["Try", AppRoute.print(AppRoute.Overview())]])
              )
          })
        )
      )
    )
  }
})

export const App = AppNoDeps.pipe(Component.provide([SignOut.layer]))
