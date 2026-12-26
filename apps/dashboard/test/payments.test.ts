// @vitest-environment happy-dom
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { Router } from "@effect/ui"
import { TabScrollIntoView } from "@zepay/ui"
import { expect, it } from "@effect/vitest"
import type { PaymentStatusGroup } from "@zepay/api-spec"
import { paymentStates } from "@zepay/domain"
import type { PaymentState } from "@zepay/domain"
import { ApiError } from "@zepay/sdk"
import { Effect, Layer, Option } from "effect"
import { App } from "../src/App.ts"
import { AuthSession } from "../src/auth/Session.ts"
import { ReachedEnd } from "../src/components/ReachedEnd.ts"
import { PaymentsPageNoDeps } from "../src/pages/payments/PaymentsPage.ts"
import { AppRoute } from "../src/routes.ts"
import { Zepay } from "../src/sdk/Zepay.ts"
import { groupOf, layerMock, mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

const rowOf = (text: string): Locator.Locator => ({
  description: `a payment row containing ${JSON.stringify(text)}`,
  all: <N extends Locator.Node>(root: N): ReadonlyArray<N> =>
    Locator.all(root, Locator.tag("tr")).filter((row) => Locator.textOf(row).includes(text))
})

const countsOfSeed = () => {
  const declined = (payment: (typeof seed.payments)[number]) =>
    payment.attempts.at(-1)?.error?._tag === "ConnectorDeclined"
  return {
    all: seed.payments.length,
    succeeded: seed.payments.filter((payment) => payment.state === "succeeded").length,
    declined: seed.payments.filter((payment) => payment.state === "failed" && declined(payment)).length,
    failed: seed.payments.filter((payment) => payment.state === "failed" && !declined(payment)).length,
    recovering: seed.payments.filter((payment) => payment.state === "recovering").length,
    inReview: seed.payments.filter(
      (payment) => payment.state === "requires_capture" && payment.fraud?.decision === "review"
    ).length,
    needsAction: seed.payments.filter(
      (payment) =>
        payment.state === "requires_payment_method" ||
        payment.state === "requires_confirmation" ||
        payment.state === "partially_captured" ||
        payment.state === "requires_action" ||
        (payment.state === "requires_capture" && payment.fraud?.decision !== "review") ||
        payment.state === "processing"
    ).length,
    canceled: seed.payments.filter((payment) => payment.state === "canceled").length,
    refunded: 1,
    needsYou: seed.payments.filter(
      (payment) => payment.state === "requires_capture" || payment.state === "partially_captured"
    ).length,
    waiting: seed.payments.filter(
      (payment) =>
        payment.state === "requires_payment_method" ||
        payment.state === "requires_confirmation" ||
        payment.state === "requires_action" ||
        payment.state === "processing" ||
        payment.state === "recovering"
    ).length
  }
}

const auth = Layer.succeed(AuthSession, {
  signIn: () => Effect.void,
  sendLink: () => Effect.void,
  signOut: () => Effect.void
})

const shellLayers = Layer.mergeAll(
  TestHost.layer(),
  Router.memory({ routes: AppRoute, url: "/payments" }),
  layerMock,
  auth
)

it.effect("gives a declined row's method icon the same tone as its badge", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(PaymentsPageNoDeps, { route: AppRoute.Payments() })
    s.expectMount(TabScrollIntoView({ value: "" }))
    s.loaded("connectors", seed.accountPage)
      .loaded("counts", countsOfSeed())
      .loaded("payments", [
        {
          data: seed.payments.filter((payment) => payment.description === "Order 1044"),
          hasMore: false
        }
      ])
    const row = rowOf("Order 1044")
    s.expect(Locator.inside(row, Locator.attr("class", "ds-badge ds-badge-danger"))).toExist()
    s.expect(Locator.inside(row, Locator.attr("class", "ds-method-icon ds-method-icon-danger"))).toExist()
  }))

it.effect("carries the status counts in the table's tabs and filters by the picked one", () =>
  Effect.gen(function*() {
    const counts = countsOfSeed()
    const s = yield* HtmlScene.make(PaymentsPageNoDeps, { route: AppRoute.Payments() })
    s.expectMount(TabScrollIntoView({ value: "" }))
    s.loaded("payments", [seed.paymentPage]).loaded("counts", counts).loaded("connectors", seed.accountPage)

    s.expect(HtmlLocator.role("tab", { name: "All" })).toExist()
    s.expect(HtmlLocator.role("tab", { name: `Succeeded, ${counts.succeeded}` })).toExist()
    s.expect(HtmlLocator.role("tab", { name: `Declined, ${counts.declined}` })).toExist()
    s.expect(Locator.text("USD 420.00")).toExist()
    // No count line above the table and no status select in the filter row.
    s.expect(Locator.text("8 payments")).toBeAbsent()
    s.expect(HtmlLocator.role("button", { name: "Any status" })).toBeAbsent()

    // Picking a tab writes the URL rather than the Model.
    s.expectMount(ReachedEnd({}))
    s.click(HtmlLocator.role("tab", { name: `Declined, ${counts.declined}` }))
      .expectExact(Router.PatchSearch)
      .resolve(Router.PatchSearch, "navigated")

    s.props({ route: AppRoute.Payments({ search: { group: "declined" } }) })
    s.expectMount(TabScrollIntoView({ value: "declined" }))
    const declined = seed.payments.filter(
      (payment) => payment.state === "failed" && payment.attempts.at(-1)?.error?._tag === "ConnectorDeclined"
    )
    s.loaded("payments", [{ data: declined, hasMore: false }])
    s.loaded("counts", counts)
    s.expect(Locator.text("Order 1044")).toExist()
    s.expect(Locator.text("Insufficient funds")).toExist()
    s.expect(Locator.text("That's everything.")).toExist()
  }))

it.effect("appends the next page when the end sentinel comes into view", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(PaymentsPageNoDeps, { route: AppRoute.Payments() })
    s.expectMount(TabScrollIntoView({ value: "" }))
    s.loaded("payments", [seed.paymentPage]).loaded("counts", countsOfSeed()).loaded("connectors", seed.accountPage)

    s.expectMount(ReachedEnd({}))
      .mounted(ReachedEnd, null)
      .loadedMore("payments", { data: seed.payments.slice(8), hasMore: false })

    s.expect(Locator.text("That's everything.")).toExist()
  }))

it.effect("keeps the total of every payment above the title while a tab is picked", () =>
  Effect.gen(function*() {
    const counts = countsOfSeed()
    const play = yield* HtmlPlay.make(App, {
      route: AppRoute.Payments(),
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
    yield* play.click(HtmlLocator.role("tab", { name: `Declined, ${counts.declined}` }))
    yield* play.expect(title).toHaveText(String(counts.all))
  }).pipe(Effect.provide(shellLayers)))

it.effect("renders the typed failure for a refused list read", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(PaymentsPageNoDeps, { route: AppRoute.Payments() })
    s.expectMount(TabScrollIntoView({ value: "" }))
    s.expectMount(TabScrollIntoView({ value: "" }))
    s.loaded("connectors", seed.accountPage)
      .loaded("counts", countsOfSeed())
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

it("puts a payment in every state into exactly one status tab", () => {
  const base = seed.payments[0]
  if (base === undefined) {
    throw new Error("the mock seed must contain a payment")
  }
  const expected = {
    requires_payment_method: "needs_action",
    requires_confirmation: "needs_action",
    processing: "needs_action",
    requires_action: "needs_action",
    requires_capture: "needs_action",
    partially_captured: "needs_action",
    recovering: "recovering",
    succeeded: "succeeded",
    failed: "failed",
    canceled: "canceled"
  } satisfies Record<PaymentState, PaymentStatusGroup>
  for (const state of paymentStates) {
    expect(groupOf({ ...base, state }), state).toBe(expected[state])
  }
})

it.effect("adds the tab counts up to all payments", () =>
  Effect.gen(function*() {
    const zepay = yield* Zepay
    const counts = yield* zepay.payments.counts({})
    expect(
      counts.succeeded + counts.declined + counts.failed + counts.recovering + counts.inReview +
        counts.needsAction + counts.canceled
    ).toBe(counts.all)
  }).pipe(Effect.provide(layerMock)))
