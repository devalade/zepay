// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import type { RoutingSimulation } from "@zepay/api-spec"
import { Effect } from "effect"
import { SelectField, SelectFieldEvents } from "@zepay/ui"
import {
  RoutingPageMessage,
  RoutingPageNoDeps,
  RunRoutingSimulation,
  SaveRoutingConfig
} from "../src/pages/routing/RoutingPage.ts"
import {
  accountsFor,
  currenciesOf,
  methodsOf,
  rankedRows,
  routingAccountsOf,
  routingPairsOf
} from "../src/pages/routing/routing.ts"
import type { RoutingAccount } from "../src/pages/routing/routing.ts"
import { formatCostPerApproval } from "../src/domain/money.ts"
import { mockAccountIds, mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

const props = { mode: "test", country: "NG" } as const

const slice = (): typeof RoutingSimulation.Type => ({
  sampleSize: 100,
  results: [
    { connectorAccountId: mockAccountIds.simulator, selections: 60, share: 0.6 },
    { connectorAccountId: mockAccountIds.stripe, selections: 30, share: 0.3 },
    { connectorAccountId: mockAccountIds.paystack, selections: 10, share: 0.1 }
  ]
})

const account = (
  id: string,
  rate: number,
  currencies: RoutingAccount["currencies"],
  methods: RoutingAccount["methods"]
): RoutingAccount => ({
  id,
  connector: "paystack",
  name: id,
  enabled: true,
  breakerOpen: false,
  rate,
  cost: undefined,
  payments: 0,
  methods,
  currencies,
  countries: ["NG"],
  simulator: false
})

const ids = (rows: ReadonlyArray<{ readonly account: RoutingAccount }>): ReadonlyArray<string> =>
  rows.map((row) => row.account.id)

it.effect("shows routing as one selection with a ranked account list", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(RoutingPageNoDeps, props)
    s.loaded("routing", seed.routing).loaded("connectors", seed.accountPage).loaded("overview", seed.overview).loaded("payments", seed.paymentPage)
    s.expect(Locator.text("Routing")).toExist()
    s.expect(Locator.text("Optimize for")).toExist()
    s.expect(Locator.text("Approval", { exact: true })).toExist()
    s.expect(Locator.text("Sandbox simulator", { exact: false })).toExist()
    s.expect(Locator.text("Rule id")).toBeAbsent()
    s.expect(Locator.text("Weighted split")).toBeAbsent()
  }))

it.effect("runs the simulator in slices", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(RoutingPageNoDeps, props)
    s.loaded("routing", seed.routing).loaded("connectors", seed.accountPage).loaded("overview", seed.overview).loaded("payments", seed.paymentPage)

    s.click(HtmlLocator.role("button", { name: "Run 1,000 payments" }))
      .expectExact(RunRoutingSimulation)
      .resolve(RunRoutingSimulation, RoutingPageMessage.CompletedRoutingSlice({ result: slice() }))
    s.expect(Locator.text("Running 2 of 10")).toExist()

    for (let completed = 1; completed < 10; completed += 1) {
      s.resolve(RunRoutingSimulation, RoutingPageMessage.CompletedRoutingSlice({ result: slice() }))
    }
    s.expect(Locator.text("Simulated share (1,000 payments)")).toExist()
    s.expect(Locator.text("600 · 60.0%")).toExist()
    s.expect(HtmlLocator.role("button", { name: "Run 1,000 payments" })).toExist()
  }))

it.effect("saves the balanced cost setting from its sheet", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(RoutingPageNoDeps, props)
    s.loaded("routing", seed.routing).loaded("connectors", seed.accountPage).loaded("overview", seed.overview).loaded("payments", seed.paymentPage)

    s.click(HtmlLocator.role("button", { name: "Edit" }))
    s.childEmit(SelectField, "optimize", SelectFieldEvents.Picked({ value: "balanced" }))
    s.click(HtmlLocator.role("button", { name: "Save" }))
      .expectExact(SaveRoutingConfig)
      .resolve(
        SaveRoutingConfig,
        RoutingPageMessage.CompletedSaveRouting({ config: { ...seed.routing, optimize: "balanced" } })
      )
    s.expect(Locator.text("Balanced (approval and cost)")).toExist()
    s.expect(Locator.text("Saved.", { exact: true })).toExist()
  }))

it.effect("offers only currency and method pairs a real provider account can take", () =>
  Effect.gen(function*() {
    const accounts = routingAccountsOf(seed.accountPage.data, seed.overview.byConnector)
    const pairs = routingPairsOf(accounts)

    // The simulator takes a card in every currency, but no real account takes a
    // wallet redirect outside XOF.
    assert.deepStrictEqual(currenciesOf(pairs, "wallet_redirect"), ["XOF"])
    assert.notInclude(methodsOf(pairs, "EUR"), "wallet_redirect")

    const s = yield* HtmlScene.make(RoutingPageNoDeps, props)
    s.loaded("routing", seed.routing).loaded("connectors", seed.accountPage).loaded("overview", seed.overview).loaded("payments", seed.paymentPage)
    s.childEmit(SelectField, "route-currency", SelectFieldEvents.Picked({ value: "EUR" }))
    s.expect(HtmlLocator.role("button", { name: "Wallet" })).toBeAbsent()
  }))

it.effect("re-ranks when the currency or the method changes", () =>
  Effect.gen(function*() {
    yield* Effect.void
    const accounts = [
      account("ngn-card", 0.9, ["NGN"], ["card"]),
      account("ngn-mobile", 0.6, ["NGN"], ["mobile_money"]),
      account("eur-card", 0.7, ["EUR"], ["card"])
    ]

    const ngn = accountsFor(accounts, { currency: "NGN", method: "card", country: "NG" }, "test")
    const eur = accountsFor(accounts, { currency: "EUR", method: "card", country: "NG" }, "test")
    const mobile = accountsFor(accounts, { currency: "NGN", method: "mobile_money", country: "NG" }, "test")

    assert.deepStrictEqual(ids(rankedRows(ngn, "approval")), ["ngn-card"])
    assert.deepStrictEqual(ids(rankedRows(eur, "approval")), ["eur-card"])
    assert.deepStrictEqual(ids(rankedRows(mobile, "approval")), ["ngn-mobile"])
  }))

it.effect("never shows a cost measured in another currency", () =>
  Effect.gen(function*() {
    assert.strictEqual(formatCostPerApproval({ currency: "NGN", amount: 500n }, "EUR"), "No cost data")
    assert.strictEqual(formatCostPerApproval({ currency: "NGN", amount: 500n }, "NGN"), "5.00 NGN / approval")
    assert.strictEqual(formatCostPerApproval(undefined, "EUR"), "No cost data")

    const s = yield* HtmlScene.make(RoutingPageNoDeps, props)
    s.loaded("routing", seed.routing).loaded("connectors", seed.accountPage).loaded("overview", seed.overview).loaded("payments", seed.paymentPage)
    s.childEmit(SelectField, "route-currency", SelectFieldEvents.Picked({ value: "EUR" }))
    s.expect(Locator.text("No cost data", { exact: true })).toExist()
  }))
