// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { TabScrollIntoView } from "@zepay/ui"
import { Effect } from "effect"
import { RefundsPageNoDeps } from "../src/pages/refunds/RefundsPage.ts"
import { RefundPageNoDeps } from "../src/pages/refunds/RefundPage.ts"
import { AppRoute } from "../src/routes.ts"
import { mockIds, mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

const refundCounts = {
  all: seed.refunds.length,
  succeeded: seed.refunds.filter((refund) => refund.state === "succeeded").length,
  pending: seed.refunds.filter((refund) => refund.state === "pending").length,
  failed: seed.refunds.filter((refund) => refund.state === "failed").length
}

it.effect("lists refunds with a tab per state and its count", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(RefundsPageNoDeps, { route: AppRoute.Refunds() })
    s.expectMount(TabScrollIntoView({ value: "" }))
    s.loaded("events", seed.eventPage).loaded("counts", refundCounts)
    s.expect(HtmlLocator.role("tab", { name: `Succeeded, ${refundCounts.succeeded}` })).toExist()
    s.expect(HtmlLocator.role("tab", { name: `Pending, ${refundCounts.pending}` })).toExist()
    s.expect(Locator.text("NGN 6,125.00")).toExist()
    s.expect(Locator.text("Shopper returned one item")).toExist()

    s.props({ route: AppRoute.Refunds({ search: { state: "pending" } }) })
    s.expectMount(TabScrollIntoView({ value: "pending" }))
    s.loaded("events", seed.eventPage).loaded("counts", refundCounts)
    s.expect(Locator.text("1 refund")).toBeAbsent()
    s.expect(Locator.text("Partial goodwill refund")).toExist()
    s.expect(Locator.text("Shopper returned one item")).toBeAbsent()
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
