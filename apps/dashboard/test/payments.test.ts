// @vitest-environment happy-dom
import { HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { Router } from "@effect/ui"
import { SelectField, SelectFieldEvents } from "@zepay/ui"
import { it } from "@effect/vitest"
import { ApiError } from "@zepay/sdk"
import { Effect, Option } from "effect"
import { PaymentsPageNoDeps } from "../src/pages/payments/PaymentsPage.ts"
import { AppRoute } from "../src/routes.ts"
import { mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

const rowOf = (text: string): Locator.Locator => ({
  description: `a payment row containing ${JSON.stringify(text)}`,
  all: <N extends Locator.Node>(root: N): ReadonlyArray<N> =>
    Locator.all(root, Locator.tag("tr")).filter((row) => Locator.textOf(row).includes(text))
})

it.effect("gives a declined row's method icon the same tone as its badge", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(PaymentsPageNoDeps, { route: AppRoute.Payments() })
    s.loaded("connectors", seed.accountPage).loaded("payments", {
      data: seed.payments.filter((payment) => payment.description === "Order 1044"),
      hasMore: false
    })
    const row = rowOf("Order 1044")
    s.expect(Locator.inside(row, Locator.attr("class", "ds-badge ds-badge-danger"))).toExist()
    s.expect(Locator.inside(row, Locator.attr("class", "ds-method-icon ds-method-icon-danger"))).toExist()
  }))

it.effect("lists a page of payments and keeps its filters in the URL", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(PaymentsPageNoDeps, { route: AppRoute.Payments() })
    s.loaded("payments", seed.paymentPage).loaded("connectors", seed.accountPage)
    s.expect(Locator.text("8 payments")).toExist()
    s.expect(Locator.text("USD 420.00")).toExist()
    s.expect(Locator.text("Next page")).toExist()

    // A filter the API supports narrows on the server: the page waits with its
    // old rows until the new args have a result.
    s.props({ route: AppRoute.Payments({ search: { state: "failed" } }) })
    s.loaded("payments", {
      data: seed.payments.filter((payment) => payment.state === "failed"),
      hasMore: false
    })
    s.expect(Locator.text("GHS 150.00")).toExist()
    s.expect(Locator.text("End of the list.")).toExist()
    // A decline and a provider outage read differently, as CONTEXT.md asks.
    s.expect(Locator.text("Declined")).toExist()
    s.expect(Locator.text("Insufficient funds")).toExist()
    s.expect(Locator.text("Providers unavailable")).toExist()

    // Picking a status writes the URL rather than the Model.
    s.childEmit(SelectField, "status", SelectFieldEvents.Picked({ value: "succeeded" }))
      .expectExact(Router.PatchSearch)
      .resolve(Router.PatchSearch, "navigated")
  }))

it.effect("renders the typed failure for a refused list read", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(PaymentsPageNoDeps, { route: AppRoute.Payments() })
    s.loaded("connectors", seed.accountPage)
      .loadFailed(
        "payments",
        new ApiError({
          type: "RateLimited",
          code: "rate_limited",
          message: "Slow down.",
          retryable: true,
          declineCode: Option.none(),
          attemptId: Option.none(),
          traceId: "trace_2",
          docUrl: "https://zepay.dev/docs/errors#rate_limited"
        })
      )
    s.expect(Locator.text("Too many requests for this merchant")).toExist()
  }))
