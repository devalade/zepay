// @vitest-environment happy-dom
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { Router } from "@effect/ui"
import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { adjust } from "effect/testing/TestClock"
import { App } from "../src/App.ts"
import { AuthSession } from "../src/auth/Session.ts"
import { AppRoute } from "../src/routes.ts"
import { layerMock, mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

const auth = Layer.succeed(AuthSession, {
  signIn: () => Effect.void,
  sendLink: () => Effect.void,
  signOut: () => Effect.void
})

const layers = Layer.mergeAll(TestHost.layer(), Router.memory({ routes: AppRoute, url: "/" }), layerMock, auth)

const props = {
  route: AppRoute.Overview(),
  dataSource: "Demo data",
  demo: true,
  mode: "test" as const,
  merchant: "Ogunlesi & Sons Trading Company",
  merchantId: "mer_01J00000000000000000000001",
  country: "NG",
  keyHint: "Demo data",
  emailSession: false
}

const search = HtmlLocator.role("combobox", { name: "Search" })

const openPalette = <M, Msg, Events>(play: HtmlPlay.HtmlPlay<M, Msg, Events>) =>
  play.keydown("document", "k", { meta: true })

const typeAndSettle = <M, Msg, Events>(play: HtmlPlay.HtmlPlay<M, Msg, Events>, value: string) =>
  Effect.gen(function*() {
    yield* play.type(search, value)
    yield* adjust("250 millis")
  })

it.effect("opens with ⌘K and closes with Escape", () =>
  Effect.gen(function*() {
    const play = yield* HtmlPlay.make(App, props)
    yield* play.expect(search).toBeAbsent()
    yield* openPalette(play)
    yield* play.expect(search).toExist()
    yield* play.expect(Locator.text("Pages")).toExist()
    yield* play.keydown(search, "Escape")
    yield* play.expect(search).toBeAbsent()
  }).pipe(Effect.provide(layers))
)

it.effect("opens with a slash", () =>
  Effect.gen(function*() {
    const play = yield* HtmlPlay.make(App, props)
    yield* play.keydown("document", "/")
    yield* play.expect(search).toExist()
  }).pipe(Effect.provide(layers))
)

it.effect("moves with the arrow keys and opens the highlighted page", () =>
  Effect.gen(function*() {
    const play = yield* HtmlPlay.make(App, props)
    yield* openPalette(play)
    // Sell lists Subscriptions before Payments, so Payments is the fourth page.
    yield* play.keydown(search, "ArrowDown")
    yield* play.keydown(search, "ArrowDown")
    yield* play.keydown(search, "ArrowDown")
    yield* play.keydown(search, "ArrowDown")
    yield* play.keydown(search, "Enter")
    yield* play.expect(search).toBeAbsent()
    yield* play.expect(Locator.text("Order 1042")).toExist()
  }).pipe(Effect.provide(layers))
)

it.effect("opens a payment when its id is pasted", () =>
  Effect.gen(function*() {
    const payment = seed.payments[0]
    if (payment === undefined) {
      throw new Error("the mock seed has a payment")
    }
    const play = yield* HtmlPlay.make(App, props)
    yield* openPalette(play)
    yield* typeAndSettle(play, payment.id)
    yield* play.expect(Locator.text(payment.description ?? "Payment")).toExist()
    yield* play.keydown(search, "Enter")
    yield* play.expect(search).toBeAbsent()
    yield* play.expect(Locator.text("Payment record")).toExist()
  }).pipe(Effect.provide(layers))
)

it.effect("opens a refund when its id is pasted", () =>
  Effect.gen(function*() {
    const refund = seed.refunds[0]
    if (refund === undefined) {
      throw new Error("the mock seed has a refund")
    }
    const play = yield* HtmlPlay.make(App, props)
    yield* openPalette(play)
    yield* typeAndSettle(play, refund.id)
    yield* play.keydown(search, "Enter")
    yield* play.expect(search).toBeAbsent()
    yield* play.expect(Locator.text(refund.reason ?? "Refund")).toExist()
  }).pipe(Effect.provide(layers))
)

it.effect("opens the providers page when an account id is pasted", () =>
  Effect.gen(function*() {
    const account = seed.accounts[0]
    if (account === undefined) {
      throw new Error("the mock seed has a provider account")
    }
    const play = yield* HtmlPlay.make(App, props)
    yield* openPalette(play)
    yield* typeAndSettle(play, account.id)
    yield* play.expect(Locator.text(account.label ?? "")).toExist()
    yield* play.keydown(search, "Enter")
    yield* play.expect(search).toBeAbsent()
    yield* play.expect(HtmlLocator.role("button", { name: "Simulator, Connected" })).toExist()
  }).pipe(Effect.provide(layers))
)

it.effect("opens the payment behind a pasted event id", () =>
  Effect.gen(function*() {
    const event = seed.events[0]
    if (event === undefined) {
      throw new Error("the mock seed has an event")
    }
    const play = yield* HtmlPlay.make(App, props)
    yield* openPalette(play)
    yield* typeAndSettle(play, event.eventId)
    yield* play.keydown(search, "Enter")
    yield* play.expect(search).toBeAbsent()
    yield* play.expect(Locator.text("Payment record")).toExist()
  }).pipe(Effect.provide(layers))
)

it.effect("says when nothing matches", () =>
  Effect.gen(function*() {
    const play = yield* HtmlPlay.make(App, props)
    yield* openPalette(play)
    yield* typeAndSettle(play, "zzzz-nothing")
    yield* play.expect(Locator.text("No results for “zzzz-nothing”")).toExist()
  }).pipe(Effect.provide(layers))
)

it.effect("moves between groups with Tab", () =>
  Effect.gen(function*() {
    const play = yield* HtmlPlay.make(App, props)
    yield* openPalette(play)
    yield* typeAndSettle(play, "ord")
    yield* play.expect(Locator.text("Payments")).toExist()
    yield* play.expect(Locator.text("Error codes")).toExist()
    yield* play.keydown(search, "Tab")
    yield* play.expect(Locator.text("Payments")).toExist()
    yield* play.expect(Locator.text("Error codes")).toBeAbsent()
    yield* play.keydown(search, "Tab")
    yield* play.expect(Locator.text("Error codes")).toExist()
  }).pipe(Effect.provide(layers))
)

it.effect("remembers the last opened item under Recent", () =>
  Effect.gen(function*() {
    const payment = seed.payments[0]
    if (payment === undefined) {
      throw new Error("the mock seed has a payment")
    }
    const play = yield* HtmlPlay.make(App, props)
    yield* openPalette(play)
    yield* typeAndSettle(play, payment.id)
    yield* play.keydown(search, "Enter")
    yield* play.expect(Locator.text("Payment record")).toExist()

    yield* openPalette(play)
    yield* play.expect(Locator.text("Recent")).toExist()
    yield* play.expect(Locator.text(payment.description ?? "Payment")).toExist()
  }).pipe(Effect.provide(layers))
)
