import { Command, Component, Head, Router, UiSchema } from "@effect/ui"
import { Html, HtmlHead } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { AuthSession } from "#auth/Session"
import { navItems, AppRoute } from "./routes.ts"
import { KeyValue } from "#components/Sheet"
import { ConnectorsPage } from "./pages/connectors/ConnectorsPage.ts"
import { ErrorsPage } from "./pages/errors/ErrorsPage.ts"
import { KeysPage } from "./pages/keys/KeysPage.ts"
import { Overview } from "./pages/Overview.ts"
import { PaymentPage } from "./pages/payments/PaymentPage.ts"
import { PaymentsPage } from "./pages/payments/PaymentsPage.ts"
import { RefundPage } from "./pages/refunds/RefundPage.ts"
import { RefundsPage } from "./pages/refunds/RefundsPage.ts"
import { RoutingPage } from "./pages/routing/RoutingPage.ts"
import { WebhooksPage } from "./pages/webhooks/WebhooksPage.ts"

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ClickedSignOut: {}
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

// The root holds the route and nothing else. Every page provides its own
// domain Layers; the entry module provides the data source above this one.
export const AppNoDeps = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute, dataSource: Schema.String, demo: Schema.Boolean }),
  model: Schema.Struct({ route: AppRoute }),
  message: AppMessage
}).make({
  init: ($) => ({ route: $.props.route }),
  update: ($, message) =>
    AppMessage.match(message, {
      ChangedRoute: ({ route }) => ({ route }),
      ClickedSignOut: () => $.set($.model).run(SignOut.make())
    }),
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route }))
  ],
  head: () => [Head.titleTemplate((title) => `${title} · Zepay`), HtmlHead.lang("en")],
  view: (h, model) =>
    h.div.class("shell").children(
      h.a.class("skip").attr("href", "#main").children("Skip to content"),
      h.header.class("topbar").children(
        h.div.class("brand").children(
          h.span.class("brand-mark").children("Z"),
          h.span.class("brand-name").children("Zepay")
        ),
        h.div.class("topbar-meta").children(
          h.span.class("hint").attr("data-source", h.props.demo ? "demo" : "live").children(
            h.props.dataSource
          ),
          h.a.class("topbar-link").attr("href", AppRoute.print(AppRoute.Errors())).children("Error codes"),
          h.button
            .class("topbar-link")
            .attr("type", "button")
            .on("click", AppMessage.ClickedSignOut())
            .children("Sign out")
        )
      ),
      h.props.demo
        ? h.p.class("demo-banner").attr("role", "status").children(
            "Demo data. No API key is loaded and nothing on this page reaches the API; every number comes from the console's own fixtures. Remove ?mock=1 to sign in."
          )
        : undefined,
      h.div.class("shell-body").children(
        h.nav.class("sidebar").attr("aria-label", "Console").children(
          h.label.class("merchant").children(
            h.span.class("merchant-label").children("Merchant"),
            h.select.disabled(true).attr("aria-label", "Merchant").children(
              h.option.attr("value", "current").children("Current merchant")
            )
          ),
          h.ul.class("nav").children(
            navItems.map((item) =>
              h.li.key(item.label).children(
                h.a
                  .class(item.match === model.route._tag && "nav-current")
                  .attr("href", item.href)
                  .attr("aria-current", item.match === model.route._tag ? "page" : undefined)
                  .children(item.label)
              )
            )
          ),
          h.div.class("sidebar-foot").children(
            h.p.class("hint").children("V1 console. Every read goes through the typed SDK.")
          )
        ),
        h.main.class("content").attr("id", "main").children(
          AppRoute.match(model.route, {
            Overview: () => Overview(h, { key: "Overview" }),
            Payments: (route) => PaymentsPage(h, { key: "Payments", props: { route } }),
            Payment: (route) => PaymentPage(h, { key: route.params.id, props: { id: route.params.id } }),
            Refunds: () => RefundsPage(h, { key: "Refunds" }),
            Refund: (route) => RefundPage(h, { key: route.params.id, props: { id: route.params.id } }),
            Connectors: () => ConnectorsPage(h, { key: "Connectors" }),
            Routing: () => RoutingPage(h, { key: "Routing" }),
            Webhooks: () => WebhooksPage(h, { key: "Webhooks" }),
            Errors: () => ErrorsPage(h, { key: "Errors" }),
            Keys: () => KeysPage(h, { key: "Keys" }),
            NotFound: () =>
              h.section.class("page").children(
                h.h1.children("Page not found"),
                h.p.class("hint").children("That URL is not a console page."),
                KeyValue(h, [["Try", AppRoute.print(AppRoute.Overview())]])
              )
          })
        )
      )
    )
})

export const App = AppNoDeps.pipe(Component.provide([SignOut.layer]))
