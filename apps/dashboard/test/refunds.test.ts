// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { SelectField, SelectFieldEvents } from "@zepay/ui"
import { Effect } from "effect"
import { RefundsPageNoDeps } from "../src/pages/refunds/RefundsPage.ts"
import { RefundPageNoDeps } from "../src/pages/refunds/RefundPage.ts"
import { mockIds, mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

it.effect("lists refunds from the event feed and filters by state", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(RefundsPageNoDeps, {})
    s.loaded("events", seed.eventPage)
    s.expect(Locator.text("2 refunds")).toExist()
    s.expect(Locator.text("NGN 6,125.00")).toExist()
    s.expect(Locator.text("Customer returned one item")).toExist()

    s.childEmit(SelectField, "refund-state", SelectFieldEvents.Picked({ value: "pending" }))
    s.expect(Locator.text("1 refund")).toExist()
    s.expect(Locator.text("Customer returned one item")).toBeAbsent()
    s.expect(Locator.text("Partial goodwill refund")).toExist()
  }))

it.effect("shows one refund's record", () =>
  Effect.gen(function*() {
    const refund = seed.refunds[0]
    if (refund === undefined) {
      throw new Error("the mock seed must contain a refund")
    }
    const s = yield* HtmlScene.make(RefundPageNoDeps, { id: mockIds.refund })
    s.loaded("refund", refund)
    s.expect(Locator.text("NGN 6,125.00")).toExist()
    s.expect(Locator.text("succeeded")).toExist()
    s.expect(HtmlLocator.role("link", { name: "Open the payment" })).toHaveAttributes({
      href: `/payments/${refund.intentId}`
    })
  }))
