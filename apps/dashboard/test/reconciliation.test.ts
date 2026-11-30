// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { TabScrollIntoView } from "@zepay/ui"
import { Effect } from "effect"
import {
  ReconciliationPageMessage,
  ReconciliationPageNoDeps,
  ResolveReconciliationMismatch
} from "../src/pages/reconciliation/ReconciliationPage.ts"
import { AppRoute } from "../src/routes.ts"
import { mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

const open = seed.reconciliationMismatches.filter((mismatch) => mismatch.state === "open")

it.effect("lists the days and every open difference with a tab per state", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ReconciliationPageNoDeps, { route: AppRoute.Reconciliation() })
    s.expectMount(TabScrollIntoView({ value: "open" }))
    s.loaded("runs", { data: seed.reconciliationRuns, hasMore: false })
      .loaded("mismatches", [{ data: open, hasMore: false }])
      .loaded("counts", seed.reconciliationMismatchCounts)
      .loaded("connectors", seed.accountPage)
    s.expect(HtmlLocator.role("tab", { name: `Open, ${seed.reconciliationMismatchCounts.open}` })).toExist()
    s.expect(
      HtmlLocator.role("tab", { name: `Resolved, ${seed.reconciliationMismatchCounts.resolved}` })
    ).toExist()
    s.expect(Locator.text("2026-11-27")).toExist()
    s.expect(Locator.text("Status differs")).toExist()
    s.expect(Locator.text("Missing in Zepay")).toExist()
    s.expect(Locator.text("Sandbox simulator")).toExist()
  }))

it.effect("opens one difference in a sheet with both sides and resolves it with a note", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ReconciliationPageNoDeps, { route: AppRoute.Reconciliation() })
    s.expectMount(TabScrollIntoView({ value: "open" }))
    s.loaded("runs", { data: seed.reconciliationRuns, hasMore: false })
      .loaded("mismatches", [{ data: open, hasMore: false }])
      .loaded("counts", seed.reconciliationMismatchCounts)
      .loaded("connectors", seed.accountPage)
    s.click(
      HtmlLocator.role("button", {
        name: "View missing at provider for sim_pay_01J00000000000000000000004"
      })
    )
    s.expect(Locator.text("Missing at provider")).toExist()
    s.expect(Locator.text("Zepay")).toExist()
    s.expect(Locator.text("Not recorded")).toExist()
    s.expect(Locator.text("4,200,000")).toExist()

    s.click(HtmlLocator.role("button", { name: "Resolve" }))
    s.expect(Locator.text("Add a note that says what was decided.")).toExist()

    s.type(
      HtmlLocator.label("What did you decide?", { exact: false }),
      "The provider settled it late; no money is missing."
    )
    s.click(HtmlLocator.role("button", { name: "Resolve" }))
    s.expectExact(ResolveReconciliationMismatch)
      .resolve(ResolveReconciliationMismatch, ReconciliationPageMessage.CompletedResolve())
      .expect(Locator.text("Difference resolved.")).toExist()
    s.expectMount(TabScrollIntoView({ value: "open" }))
  }))
