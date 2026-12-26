// @vitest-environment happy-dom
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Html } from "@effect/ui/html"
import { TabScrollIntoView } from "@zepay/ui"
import { Effect, Layer, Schema } from "effect"
import { adjust } from "effect/testing/TestClock"
import { SignInNoDeps } from "../src/auth/SignIn.ts"
import { AppNoDeps } from "../src/App.ts"
import { CommandPalette } from "../src/components/CommandPalette.ts"
import { ConnectorsPageNoDeps } from "../src/pages/connectors/ConnectorsPage.ts"
import { ErrorsPageNoDeps } from "../src/pages/errors/ErrorsPage.ts"
import { KeysPageNoDeps } from "../src/pages/keys/KeysPage.ts"
import { OverviewNoDeps } from "../src/pages/Overview.ts"
import { PaymentPageNoDeps } from "../src/pages/payments/PaymentPage.ts"
import { PaymentsPageNoDeps } from "../src/pages/payments/PaymentsPage.ts"
import { RefundPageNoDeps } from "../src/pages/refunds/RefundPage.ts"
import { RefundsPageNoDeps } from "../src/pages/refunds/RefundsPage.ts"
import { ReconciliationPageNoDeps } from "../src/pages/reconciliation/ReconciliationPage.ts"
import { RoutingPageNoDeps } from "../src/pages/routing/RoutingPage.ts"
import { SettingsPage } from "../src/pages/Settings.ts"
import { WebhooksPageNoDeps } from "../src/pages/webhooks/WebhooksPage.ts"
import { layerMock, mockIds, mockSeed } from "../src/sdk/Mock.ts"
import { AppRoute, paymentsRoute } from "../src/routes.ts"

// Words that describe how the console is built. They belong in the design
// system and in code, never in copy a merchant reads.
const banned = [
  ["URL", /\burls?\b/iu],
  ["cursor", /\bcursors?\b/iu],
  ["schema", /\bschemas?\b/iu],
  ["SDK", /\bsdks?\b/iu],
  ["typed", /\btyped\b/iu],
  ["minor units", /\bminor units?\b/iu],
  ["session storage", /\bsession ?storage\b/iu],
  ["decode", /\bdecod(?:e|ed|es|ing)\b/iu]
] as const

const copyOf = (root: Locator.Node): string => {
  const parts = [Locator.textOf(root)]
  for (const element of Locator.elements(root)) {
    for (const name of ["aria-label", "placeholder", "title", "data-tip", "alt"]) {
      const value = element.attrs?.[name]
      if (value !== undefined && value !== "") {
        parts.push(value)
      }
    }
  }
  return parts.join("\n")
}

const expectClean = (page: string, root: Locator.Node): void => {
  const copy = copyOf(root)
  for (const [word, pattern] of banned) {
    const match = pattern.exec(copy)
    const snippet =
      match === null ? "" : copy.slice(Math.max(0, match.index - 60), match.index + 60).replaceAll("\n", " ")
    assert.isNull(match, `${page} shows “${word}” in rendered copy: …${snippet}…`)
  }
}

const seed = mockSeed()

const SettingsHarness = Html.component({
  name: "SettingsHarness",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Schema.Never
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    SettingsPage(h, {
      key: "Settings",
      props: {
        merchant: "Ogunlesi & Sons Trading Company",
        demo: true,
        dataSource: "Demo data"
      }
    })
})

it.effect("sign-in copy stays about signing in", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SignInNoDeps, {})
    expectClean("sign-in", s.root)
  }))

it.effect("overview copy stays about the merchant's payments", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(OverviewNoDeps, {
      merchant: "Ogunlesi & Sons Trading Company",
      mode: "test",
      demo: true,
      country: "NG"
    })
    s.loaded("overview", seed.overview)
      .loaded("previous", seed.overview)
      .loaded("connectors", seed.accountPage)
      .loaded("payments", { data: seed.payments, hasMore: false })
      .loaded("endpoints", seed.endpointPage)
      .loaded("subscriptionCounts", seed.subscriptionCounts)
    expectClean("overview", s.root)
  }))

it.effect("payments copy stays about the merchant's payments", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(PaymentsPageNoDeps, { route: paymentsRoute })
    s.expectMount(TabScrollIntoView({ value: "" }))
    s.loaded("payments", [{ data: seed.paymentPage.data, hasMore: false }])
      .loaded("counts", {
        all: seed.payments.length,
        succeeded: 0,
        declined: 0,
        failed: 0,
        recovering: 0,
        inReview: 0,
        needsAction: 0,
        canceled: 0,
        refunded: 0,
        needsYou: 0,
        waiting: 0
      })
      .loaded("connectors", seed.accountPage)
    expectClean("payments", s.root)
  }))

it.effect("payment detail copy stays about the payment", () =>
  Effect.gen(function*() {
    const payment = seed.payments[0]
    assert.isDefined(payment, "the mock seed has a payment")
    const s = yield* HtmlScene.make(PaymentPageNoDeps, { id: mockIds.payment })
    s.loaded("payment", payment)
      .loaded("events", seed.eventPage)
      .loaded("connectors", seed.accountPage)
    expectClean("payment detail", s.root)
  }))

it.effect("refunds copy stays about refunds", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(RefundsPageNoDeps, { route: AppRoute.Refunds() })
    s.expectMount(TabScrollIntoView({ value: "" }))
    s.loaded("events", seed.eventPage).loaded("counts", {
      all: seed.refunds.length,
      succeeded: seed.refunds.filter((refund) => refund.state === "succeeded").length,
      pending: seed.refunds.filter((refund) => refund.state === "pending").length,
      failed: seed.refunds.filter((refund) => refund.state === "failed").length
    })
    expectClean("refunds", s.root)
  }))

it.effect("refund detail copy stays about the refund", () =>
  Effect.gen(function*() {
    const refund = seed.refunds[0]
    assert.isDefined(refund, "the mock seed has a refund")
    const s = yield* HtmlScene.make(RefundPageNoDeps, { id: mockIds.refund })
    s.loaded("refund", refund)
    expectClean("refund detail", s.root)
  }))

it.effect("reconciliation copy stays about differences", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ReconciliationPageNoDeps, { route: AppRoute.Reconciliation() })
    s.expectMount(TabScrollIntoView({ value: "open" }))
    s.loaded("runs", { data: seed.reconciliationRuns, hasMore: false })
      .loaded("mismatches", [
        {
          data: seed.reconciliationMismatches.filter((mismatch) => mismatch.state === "open"),
          hasMore: false
        }
      ])
      .loaded("counts", seed.reconciliationMismatchCounts)
      .loaded("connectors", seed.accountPage)
    expectClean("reconciliation", s.root)
  }))

it.effect("providers copy stays about provider accounts", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ConnectorsPageNoDeps, { mode: "test" })
    s.loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    expectClean("providers", s.root)
  }))

it.effect("routing copy stays about routing", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(RoutingPageNoDeps, { mode: "test", country: "NG" })
    s.loaded("routing", seed.routing)
      .loaded("connectors", seed.accountPage)
      .loaded("overview", seed.overview)
      .loaded("payments", seed.paymentPage)
    expectClean("routing", s.root)
  }))

it.effect("webhooks copy stays about deliveries", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(WebhooksPageNoDeps, {})
    s.loaded("endpoints", seed.endpointPage).loaded("events", seed.eventPage)
    expectClean("webhooks", s.root)
  }))

it.effect("errors copy stays about outcomes", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ErrorsPageNoDeps, {})
    s.loaded("taxonomy", seed.taxonomy)
    expectClean("errors", s.root)
  }))

it.effect("keys copy stays about keys", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(KeysPageNoDeps, {})
    s.loaded("keys", seed.keyPage)
    expectClean("keys", s.root)
  }))

it.effect("settings copy stays about the session", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SettingsHarness, {})
    expectClean("settings", s.root)
  }))

it.effect("command palette copy stays about finding things", () =>
  Effect.gen(function*() {
    const play = yield* HtmlPlay.make(CommandPalette, { recent: [] })
    expectClean("command palette", play.root.container)
    yield* play.type(HtmlLocator.role("combobox", { name: "Search" }), "zzzz-nothing")
    yield* adjust("250 millis")
    expectClean("command palette", play.root.container)
  }).pipe(Effect.provide(Layer.merge(TestHost.layer(), layerMock)))
)

it.effect("the shell and the not-found page stay about the console", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(AppNoDeps, {
      route: AppRoute.NotFound({ params: { "*": "missing" } }),
      dataSource: "Demo data",
      demo: true,
      mode: "test",
      merchant: "Ogunlesi & Sons Trading Company",
      merchantId: "mer_01J00000000000000000000001",
      country: "NG",
      keyHint: "Demo data",
  emailSession: false
    })
    expectClean("not found", s.root)
  }))
