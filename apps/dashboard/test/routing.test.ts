// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import type { RoutingSimulation } from "@zepay/api-spec"
import { Effect } from "effect"
import { OrderedMultiSelect, OrderedMultiSelectEvents, SelectField, SelectFieldEvents } from "@zepay/ui"
import {
  RoutingPageMessage,
  RoutingPageNoDeps,
  RunRoutingSimulation,
  SaveRoutingConfig
} from "../src/pages/routing/RoutingPage.ts"
import { mockAccountIds, mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

const slice = (): typeof RoutingSimulation.Type => ({
  sampleSize: 100,
  results: [
    { connectorAccountId: mockAccountIds.simulator, selections: 60, share: 0.6 },
    { connectorAccountId: mockAccountIds.stripe, selections: 30, share: 0.3 },
    { connectorAccountId: mockAccountIds.paystack, selections: 10, share: 0.1 }
  ]
})

it.effect("runs the simulator in slices and moves the split", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(RoutingPageNoDeps, {})
    s.loaded("routing", seed.routing).loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    s.expect(Locator.text("Rules (2)")).toExist()
    s.expect(Locator.text("rule_ngn_cards")).toExist()

    s.click(HtmlLocator.role("button", { name: "Run 1,000 payments" }))
      .expectExact(RunRoutingSimulation)
      .resolve(RunRoutingSimulation, RoutingPageMessage.CompletedRoutingSlice({ result: slice() }))
    s.expect(Locator.text("Running 2 of 10")).toExist()

    for (let completed = 1; completed < 10; completed += 1) {
      s.resolve(RunRoutingSimulation, RoutingPageMessage.CompletedRoutingSlice({ result: slice() }))
    }
    s.expect(Locator.text("After (1,000 payments)")).toExist()
    s.expect(Locator.text("600 · 60.0%")).toExist()
    s.expect(HtmlLocator.role("button", { name: "Run 1,000 payments" })).toExist()
  }))

it.effect("saves the balanced cost setting", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(RoutingPageNoDeps, {})
    s.loaded("routing", seed.routing).loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    s.childEmit(SelectField, "optimize", SelectFieldEvents.Picked({ value: "balanced" }))
    s.click(HtmlLocator.role("button", { name: "Save cost setting" }))
      .expectExact(SaveRoutingConfig)
      .resolve(
        SaveRoutingConfig,
        RoutingPageMessage.CompletedSaveRouting({ config: { ...seed.routing, optimize: "balanced" } })
      )
    s.expect(Locator.text("Saved · Balanced", { exact: true })).toExist()
  }))

it.effect("saves a rule through the API schema", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(RoutingPageNoDeps, {})
    s.loaded("routing", seed.routing).loaded("connectors", seed.accountPage).loaded("overview", seed.overview)
    s.type(HtmlLocator.label("Rule id"), "rule_eur")
    s.childEmit(SelectField, "rule-currency", SelectFieldEvents.Picked({ value: "EUR" }))
    s.childEmit(OrderedMultiSelect, "rule-accounts", OrderedMultiSelectEvents.Added({ value: mockAccountIds.simulator }))
    s.childEmit(OrderedMultiSelect, "rule-accounts", OrderedMultiSelectEvents.Added({ value: mockAccountIds.stripe }))
    s.click(HtmlLocator.role("button", { name: "Add rule" }))
      .expectExact(SaveRoutingConfig)
      .resolve(SaveRoutingConfig, RoutingPageMessage.CompletedSaveRouting({ config: seed.routing }))
    s.expect(Locator.text("Saved.", { exact: true })).toExist()
  }))
