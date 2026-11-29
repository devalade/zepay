// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { SelectField, SelectFieldEvents } from "@zepay/ui"
import { Effect } from "effect"
import { ErrorsPageNoDeps } from "../src/pages/errors/ErrorsPage.ts"
import { mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()
const connectorErrors = seed.taxonomy.errors.filter((entry) => entry.kind === "connector").length

it.effect("browses the taxonomy and filters by class", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ErrorsPageNoDeps, {})
    s.loaded("taxonomy", seed.taxonomy)
    s.expect(Locator.text(`${seed.taxonomy.errors.length} of ${seed.taxonomy.errors.length} errors`)).toExist()
    // Every row carries the console's own copy, not a generic message.
    s.expect(
      Locator.text("The payment was declined. Read the decline reason before you retry. Another provider account may approve the same payment.")
    ).toExist()

    s.childEmit(SelectField, "error-kind", SelectFieldEvents.Picked({ value: "connector" }))
    s.expect(Locator.text(`${connectorErrors} of ${seed.taxonomy.errors.length} errors`)).toExist()
    s.expect(Locator.text("PaymentNotFound")).toBeAbsent()

    s.type(HtmlLocator.label("Search"), "timeout")
    s.expect(Locator.text("ConnectorTimeout")).toExist()
    s.expect(Locator.text("ConnectorDeclined")).toBeAbsent()
  }))
