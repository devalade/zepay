// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { ApiError } from "@zepay/sdk"
import { Effect, Option } from "effect"
import { OverviewNoDeps } from "../src/pages/Overview.ts"
import { mockAccountIds, mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

it.effect("renders the window's authorization rate, volume and connector health", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(OverviewNoDeps, {})
    s.loaded("overview", seed.overview)
      .loaded("connectors", seed.accountPage)
      .expect(Locator.text("50.0%")).toExist()
      // 6 of 12 payments authorized, so the hint under the rate says so.
      .expect(Locator.text("6 of 12 payments")).toExist()
      .expect(Locator.text("NGN 96,800.00")).toExist()
      .expect(Locator.text("XOF 4,200,000")).toExist()
      .expect(Locator.text("ZAR 1,250.00")).toExist()
      // Errors by class come from public codes, not error tags.
      .expect(Locator.text("payment_declined")).toExist()
      .expect(Locator.text("Connector health")).toExist()

    // A connector row drills into that connector's payments through the URL.
    s.expect(HtmlLocator.role("link", { name: "Stripe · NG cards" })).toHaveAttributes({
      href: `/payments?connectorAccountId=${mockAccountIds.stripe}`
    })
    assert.equal(seed.overview.payments, 12)
  }))

it.effect("renders the typed failure when the overview cannot load", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(OverviewNoDeps, {})
    s.loaded("connectors", seed.accountPage).loadFailed(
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
    s.expect(Locator.text("The API key is missing or invalid")).toExist()
  }))
