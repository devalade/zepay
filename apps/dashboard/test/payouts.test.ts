// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Dialog, DialogEvents } from "@effect/ui-kit"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { TabScrollIntoView } from "@zepay/ui"
import { Effect } from "effect"
import { RequestFailed } from "@zepay/sdk"
import {
  MintPayoutKey,
  PayoutsPageMessage,
  PayoutsPageNoDeps,
  SendPayout
} from "../src/pages/payouts/PayoutsPage.ts"
import { AppRoute } from "../src/routes.ts"
import { mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

const first = seed.payouts[0]

if (first === undefined) {
  throw new Error("the demo seed has no payout")
}

const counts = {
  all: seed.payouts.length,
  pending: seed.payouts.filter((payout) => payout.state === "pending").length,
  processing: seed.payouts.filter((payout) => payout.state === "processing").length,
  succeeded: seed.payouts.filter((payout) => payout.state === "succeeded").length,
  failed: seed.payouts.filter((payout) => payout.state === "failed").length
}

const page = { data: seed.payouts, hasMore: false }

// The sheet's footer action and the list action share a name, so the sheet one
// is found where the sheet draws it.
const sheetButton = (name: string) =>
  Locator.inside(Locator.attr("class", "ds-sheet-foot"), HtmlLocator.role("button", { name }))

it.effect("lists payouts with no send form on the page", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PayoutsPageNoDeps, { route: AppRoute.Payouts() })
    s.expectMount(TabScrollIntoView({ value: "" }))
    s.loaded("counts", counts)
      .loaded("payouts", page)
      .loaded("connectors", seed.accountPage)

    s.expect(Locator.text(first.recipient.phoneNumber)).toExist()
    s.expect(HtmlLocator.role("button", { name: "Send payout" })).toExist()
    s.expect(HtmlLocator.label("Phone number", { exact: false })).toBeAbsent()
    s.expect(HtmlLocator.label("Amount", { exact: false })).toBeAbsent()
  }))

it.effect("sends a payout from the sheet and closes it with a toast", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PayoutsPageNoDeps, { route: AppRoute.Payouts() })
    s.expectMount(TabScrollIntoView({ value: "" }))
    s.loaded("counts", counts)
      .loaded("payouts", page)
      .loaded("connectors", seed.accountPage)

    s.click(HtmlLocator.role("button", { name: "Send payout" }))
    s.type(HtmlLocator.label("Phone number", { exact: false }), "22997000000")
    s.type(HtmlLocator.label("Amount", { exact: false }), "5000")
    s.click(sheetButton("Send payout"))
      .resolve(MintPayoutKey, PayoutsPageMessage.MintedPayoutKey({ key: "key-1" }))
      .expectExact(SendPayout)
      .resolve(SendPayout, PayoutsPageMessage.CompletedSend({ payout: { id: first.id } }))
      .loaded("selected", first)

    s.expectMount(TabScrollIntoView({ value: "" }))
    s.expect(HtmlLocator.label("Phone number", { exact: false })).toBeAbsent()
    s.expect(Locator.text("sent.")).toExist()
  }))

it.effect("asks before a half-written payout is thrown away", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PayoutsPageNoDeps, { route: AppRoute.Payouts() })
    s.expectMount(TabScrollIntoView({ value: "" }))
    s.loaded("counts", counts)
      .loaded("payouts", page)
      .loaded("connectors", seed.accountPage)

    s.click(HtmlLocator.role("button", { name: "Send payout" }))
    s.type(HtmlLocator.label("Phone number", { exact: false }), "22997000000")
    s.click(HtmlLocator.role("button", { name: "Cancel" }))
    s.expect(Locator.text("Discard this payout?", { exact: true })).toExist()
    s.click(HtmlLocator.role("button", { name: "Discard" }))
    s.expect(HtmlLocator.label("Phone number", { exact: false })).toBeAbsent()
  }))

const request = (amount: bigint) => ({
  amount: { currency: "XOF" as const, amount },
  recipient: { phoneNumber: "22997000000", network: "mtn" as const, country: "BJ" }
})

const failed = PayoutsPageMessage.FailedSend({
  failure: new RequestFailed({ reason: "transport", message: "The send timed out." })
})

const openFilledForm = Effect.gen(function* () {
  const s = yield* HtmlScene.make(PayoutsPageNoDeps, { route: AppRoute.Payouts() })
  s.expectMount(TabScrollIntoView({ value: "" }))
  s.loaded("counts", counts)
    .loaded("payouts", page)
    .loaded("connectors", seed.accountPage)
  s.click(HtmlLocator.role("button", { name: "Send payout" }))
  s.type(HtmlLocator.label("Phone number", { exact: false }), "22997000000")
  s.type(HtmlLocator.label("Amount", { exact: false }), "5000")
  return s
})

it.effect("sends once and keeps the sheet while the payout is on its way", () =>
  Effect.gen(function* () {
    const s = yield* openFilledForm
    s.click(sheetButton("Send payout"))
    // A second click has nothing to press, from the moment the key is being minted.
    s.expect(sheetButton("Send payout")).toBeDisabled()
    s.expect(sheetButton("Cancel")).toBeDisabled()
    s.keepPending(MintPayoutKey)
    s.childEmit(Dialog, "send-payout", DialogEvents.RequestedClose({ reason: "close-press" }))
    s.expect(HtmlLocator.label("Phone number", { exact: false })).toExist()
    s.expect(Locator.text("Discard this payout?", { exact: true })).toBeAbsent()

    s.resolve(MintPayoutKey, PayoutsPageMessage.MintedPayoutKey({ key: "key-1" }))
      .expectExact(SendPayout.make({ request: request(5000n), idempotencyKey: "key-1" }))
    s.expect(sheetButton("Send payout")).toBeDisabled()
    s.resolve(SendPayout, failed)
  }))

it.effect("reuses the key when the same payout is sent again after a failure", () =>
  Effect.gen(function* () {
    const s = yield* openFilledForm
    s.click(sheetButton("Send payout"))
      .resolve(MintPayoutKey, PayoutsPageMessage.MintedPayoutKey({ key: "key-1" }))
      .resolve(SendPayout, failed)
    s.click(sheetButton("Send payout"))
      .expectExact(SendPayout.make({ request: request(5000n), idempotencyKey: "key-1" }))
      .resolve(SendPayout, failed)
  }))

it.effect("mints a new key when the payout was edited after a failure", () =>
  Effect.gen(function* () {
    const s = yield* openFilledForm
    s.click(sheetButton("Send payout"))
      .resolve(MintPayoutKey, PayoutsPageMessage.MintedPayoutKey({ key: "key-1" }))
      .resolve(SendPayout, failed)
    s.type(HtmlLocator.label("Amount", { exact: false }), "6000")
    s.click(sheetButton("Send payout"))
      .resolve(MintPayoutKey, PayoutsPageMessage.MintedPayoutKey({ key: "key-2" }))
      .expectExact(SendPayout.make({ request: request(6000n), idempotencyKey: "key-2" }))
      .resolve(SendPayout, failed)
  }))

it.effect("mints a new key for the same payout once the form was discarded", () =>
  Effect.gen(function* () {
    const s = yield* openFilledForm
    s.click(sheetButton("Send payout"))
      .resolve(MintPayoutKey, PayoutsPageMessage.MintedPayoutKey({ key: "key-1" }))
      .resolve(SendPayout, failed)
    s.click(sheetButton("Cancel"))
    s.click(HtmlLocator.role("button", { name: "Discard" }))
    s.click(HtmlLocator.role("button", { name: "Send payout" }))
    s.click(sheetButton("Send payout"))
      .resolve(MintPayoutKey, PayoutsPageMessage.MintedPayoutKey({ key: "key-2" }))
      .expectExact(SendPayout.make({ request: request(5000n), idempotencyKey: "key-2" }))
      .resolve(SendPayout, failed)
  }))
