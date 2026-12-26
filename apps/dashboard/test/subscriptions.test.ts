// @vitest-environment happy-dom
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Dialog, DialogEvents } from "@effect/ui-kit"
import { Locator, TestHost } from "@effect/ui/testing"
import { Router } from "@effect/ui"
import { TabScrollIntoView } from "@zepay/ui"
import { it } from "@effect/vitest"
import { Subscription } from "@zepay/domain"
import { DateTime, Effect, Layer, Schema } from "effect"
import { App } from "../src/App.ts"
import { AuthSession } from "../src/auth/Session.ts"
import {
  CancelSubscription,
  SubscriptionPageMessage,
  SubscriptionPageNoDeps
} from "../src/pages/subscriptions/SubscriptionPage.ts"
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

// The page compares the period end with the real time, so the dates are far off.
const running: Subscription = Schema.decodeSync(Subscription)({
  id: "sub_01J00000000000000000000001",
  merchantId: "mer_01J00000000000000000000001",
  productId: "prod_01J00000000000000000000001",
  priceId: "price_01J00000000000000000000001",
  subscriberEmail: "ada@example.com",
  state: "active",
  amount: { currency: "NGN", amount: "8000000" },
  interval: "month",
  anchorAt: "2020-01-01T00:00:00.000Z",
  currentPeriodStart: "2099-02-01T00:00:00.000Z",
  currentPeriodEnd: "2099-03-01T00:00:00.000Z",
  periodIndex: 2,
  cancelAtPeriodEnd: false,
  methodKind: "card",
  firstPaymentId: "pay_01J00000000000000000000001",
  createdAt: "2020-01-01T00:00:00.000Z",
  updatedAt: "2020-01-01T00:00:00.000Z"
})
const over = DateTime.makeUnsafe("2020-03-01T00:00:00Z")

const detailScene = (subscription: Subscription) =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(SubscriptionPageNoDeps, { id: subscription.id })
    s.loaded("subscription", {
      subscription: { ...subscription, product: { name: "Ledger" } },
      periods: [],
      renewals: [],
      payments: []
    })
    return s
  })

const cancelButton = HtmlLocator.role("button", { name: "Cancel subscription" })
const confirmCancel = Locator.inside(Locator.attr("class", "ds-dialog-actions"), cancelButton)
const fact = (label: string) =>
  Locator.inside(Locator.attr("class", "ds-facts"), Locator.text(label, { exact: true }))

it.effect("cancels only once confirmed and stops promising a renewal", () =>
  Effect.gen(function*() {
    const s = yield* detailScene(running)
    s.expect(fact("Next renewal")).toExist()
    s.click(cancelButton)
    s.expect(Locator.text(
      "Access continues until 2099-03-01, the end of the paid billing period. Nothing is refunded automatically."
    )).toExist()

    s.click(confirmCancel).expectExact(CancelSubscription.make({ id: running.id }))
    s.expect(Locator.text("Cancel this subscription?")).toBeAbsent()
    s.resolve(
      CancelSubscription,
      SubscriptionPageMessage.CanceledSubscription({
        subscription: { ...running, state: "canceling", cancelAtPeriodEnd: true }
      })
    )

    s.expect(fact("Next renewal")).toBeAbsent()
    s.expect(fact("Access ends")).toExist()
    s.expect(cancelButton).toBeAbsent()
  }))

it.effect("keeps the subscription when the cancel is called off", () =>
  Effect.gen(function*() {
    const s = yield* detailScene(running)
    s.click(cancelButton)
    s.expect(HtmlLocator.role("button", { name: "Keep subscription" })).toExist()
    // "Keep subscription" closes the dialog, which the kit dialog reports as a close request.
    s.childEmit(Dialog, "cancel-subscription", DialogEvents.RequestedClose({ reason: "close-press" }))
    s.expect(Locator.text("Cancel this subscription?")).toBeAbsent()
    s.expect(fact("Next renewal")).toExist()
  }))

it.effect("promises no more access when the paid period is over", () =>
  Effect.gen(function*() {
    const s = yield* detailScene({ ...running, state: "past_due", currentPeriodEnd: over })
    s.expect(fact("Overdue")).toExist()
    s.click(cancelButton)
    s.expect(Locator.text("The paid billing period ended on 2020-03-01. Nothing is refunded automatically."))
      .toExist()
    s.expect(Locator.text("Access continues")).toBeAbsent()
  }))

it.effect("says when an ended subscription ended and offers no cancel", () =>
  Effect.gen(function*() {
    const s = yield* detailScene({ ...running, state: "ended", currentPeriodEnd: over })
    s.expect(fact("Next renewal")).toBeAbsent()
    s.expect(fact("Ended")).toExist()
    s.expect(cancelButton).toBeAbsent()
  }))
