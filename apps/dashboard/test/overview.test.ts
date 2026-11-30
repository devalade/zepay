// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { ApiError } from "@zepay/sdk"
import { Effect, Option } from "effect"
import { OverviewNoDeps } from "../src/pages/Overview.ts"
import { mockAccountIds, mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()
const props = {
  merchant: "Ogunlesi & Sons Trading Company",
  mode: "test",
  demo: true,
  country: "NG"
} as const

it.effect("renders the hero, currency cards, provider health and recent payments", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(OverviewNoDeps, props)
    s.loaded("overview", seed.overview)
      .loaded("previous", seed.overview)
      .loaded("connectors", seed.accountPage)
      .loaded("payments", { data: seed.payments, hasMore: false })
      .loaded("endpoints", seed.endpointPage)
      .loaded("subscriptionCounts", seed.subscriptionCounts)
    s.expect(Locator.text("114,800.00")).toExist()
    s.expect(Locator.text("7 of 14 payments authorized · 50.0%")).toExist()
    s.expect(Locator.text("Recovered 18,000.00")).toExist()
    s.expect(Locator.text("4,200,000")).toExist()
    s.expect(Locator.text("1,250.00")).toExist()
    s.expect(Locator.text("0.00")).toExist()
    s.expect(Locator.text("Provider health")).toExist()
    s.expect(Locator.text("network token 100.0%")).toExist()
    s.expect(Locator.text("card 50.0%")).toExist()
    s.expect(Locator.text("Decline spike")).toExist()
    s.expect(Locator.text("Recent payments")).toExist()
    s.expect(Locator.text("Order 1042")).toExist()

    // The hero shows the primary currency, so its card is left out of the row.
    s.expect(Locator.attr("class", "currency-card")).toHaveCount(8)
    s.expect(Locator.text("GBP")).toExist()
    s.expect(Locator.text("USD")).toExist()

    // A provider row drills into that provider's payments through the URL.
    s.expect(HtmlLocator.role("link", { name: "Stripe · NG cards" })).toHaveAttributes({
      href: `/payments?connectorAccountId=${mockAccountIds.stripe}`
    })
    assert.equal(seed.overview.payments, 14)
  }))

it.effect("renders the typed failure when the overview cannot load", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(OverviewNoDeps, props)
    s.loaded("connectors", seed.accountPage)
      .loaded("payments", seed.paymentPage)
      .loaded("endpoints", seed.endpointPage)
      .loaded("subscriptionCounts", seed.subscriptionCounts)
      .loadFailed(
        "overview",
        new ApiError({
          type: "Unauthorized",
          code: "unauthorized",
          message: "The API key is missing or invalid.",
          retryable: false,
          declineCode: Option.none(),
          attemptId: Option.none(),
          traceId: "trace_1",
          docUrl: "https://zepay.dev/docs/errors#unauthorized"
        })
      )
    s.expect(Locator.text("The key is missing or not valid")).toExist()
  }))
