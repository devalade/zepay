// @vitest-environment happy-dom
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { Router } from "@effect/ui"
import { TabScrollIntoView } from "@zepay/ui"
import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { App } from "../src/App.ts"
import { AuthSession } from "../src/auth/Session.ts"
import { SubscriptionsPageNoDeps } from "../src/pages/subscriptions/SubscriptionsPage.ts"
import { AppRoute } from "../src/routes.ts"
import { layerMock, mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()
const counts = seed.subscriptionCounts

const auth = Layer.succeed(AuthSession, {
  signIn: () => Effect.void,
  sendLink: () => Effect.void,
  signOut: () => Effect.void
})

const shellLayers = Layer.mergeAll(
  TestHost.layer(),
  Router.memory({ routes: AppRoute, url: "/subscriptions" }),
  layerMock,
  auth
)

it.effect("keeps the total in the title and each state's count on its tab", () =>
  Effect.gen(function*() {
    const play = yield* HtmlPlay.make(App, {
      route: AppRoute.Subscriptions(),
      dataSource: "Demo data",
      demo: true,
      mode: "test",
      merchant: "Ogunlesi & Sons Trading Company",
      merchantId: "mer_01J00000000000000000000001",
      country: "NG",
      keyHint: "Demo data",
      emailSession: false
    })
    const title = Locator.inside(
      Locator.attr("class", "topbar-title"),
      Locator.attr("class", "topbar-count")
    )
    yield* play.expect(title).toHaveText(String(counts.all))
    yield* play.expect(HtmlLocator.role("tab", { name: "All" })).toExist()
    yield* play.expect(HtmlLocator.role("tab", { name: `Active, ${counts.active}` })).toExist()
    yield* play.expect(HtmlLocator.role("tab", { name: `Ended, ${counts.ended}` })).toExist()
  }).pipe(Effect.provide(shellLayers)))

it.effect("opens on All and lists the total in one place", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SubscriptionsPageNoDeps, { route: AppRoute.Subscriptions() })
    s.loaded("counts", counts)
    s.loaded("subscriptions", { data: [], hasMore: false })
    s.expectMount(TabScrollIntoView({ value: "" }))
    s.expect(HtmlLocator.role("tab", { name: "All" })).toHaveAttribute("aria-selected", "true")
    s.expect(HtmlLocator.role("tab", { name: "All" })).toHaveText("All")
    s.expect(Locator.text("No subscriptions yet")).toExist()
  }))
