// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { RequestFailed } from "@zepay/sdk"
import { Effect } from "effect"
import { SaveFraudRules, SettingsMessage, SettingsView } from "../src/pages/Settings.ts"
import { mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

const props = {
  merchant: "Ogunlesi & Sons Trading Company",
  demo: true,
  dataSource: "Sample data"
}

it.effect("shows the fraud rules as a summary, with no form on the page", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SettingsView, props)
    s.loaded("fraud", seed.fraud)

    s.expect(Locator.text("Fraud rules")).toExist()
    s.expect(Locator.text("amount, velocity, country, blocklist")).toExist()
    s.expect(Locator.text("NGN 50,000.00")).toExist()
    s.expect(Locator.text("1 email")).toExist()
    s.expect(Locator.text("0 countries")).toExist()
    s.expect(HtmlLocator.role("button", { name: "Edit fraud rules" })).toExist()

    // The labelled controls live in the sheet, not on the page.
    s.expect(HtmlLocator.label("Review at score")).toBeAbsent()
    s.expect(HtmlLocator.label("Blocked emails")).toBeAbsent()
    s.expect(HtmlLocator.role("button", { name: "Save fraud rules" })).toBeAbsent()
  }))

it.effect("puts the rules in a sheet and closes it after a save", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SettingsView, props)
    s.loaded("fraud", seed.fraud)

    s.click(HtmlLocator.role("button", { name: "Edit fraud rules" }))
    s.expect(HtmlLocator.label("Blocked emails")).toHaveValue("blocked@example.com")

    s.click(HtmlLocator.role("button", { name: "Save fraud rules" }))
      .expectExact(SaveFraudRules)
      .resolve(SaveFraudRules, SettingsMessage.CompletedSave({ rules: seed.fraud }))

    s.expect(HtmlLocator.label("Blocked emails")).toBeAbsent()
    s.expect(Locator.text("Fraud rules saved.")).toExist()
  }))

it.effect("keeps the typed values when the save fails, then asks before discarding", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SettingsView, props)
    s.loaded("fraud", seed.fraud)

    s.click(HtmlLocator.role("button", { name: "Edit fraud rules" }))
    s.type(HtmlLocator.label("Blocked emails"), "shopper@blocked.test")
    s.click(HtmlLocator.role("button", { name: "Save fraud rules" }))
      .expectExact(SaveFraudRules)
      .resolve(
        SaveFraudRules,
        SettingsMessage.FailedSave({
          failure: new RequestFailed({ reason: "transport", message: "The transport gave up." })
        })
      )

    s.expect(HtmlLocator.role("alert")).toExist()
    s.expect(HtmlLocator.label("Blocked emails")).toHaveValue("shopper@blocked.test")

    s.click(HtmlLocator.role("button", { name: "Cancel" }))
    s.expect(Locator.text("Discard your changes?", { exact: true })).toExist()
    s.click(HtmlLocator.role("button", { name: "Discard" }))
    s.expect(HtmlLocator.label("Blocked emails")).toBeAbsent()
  }))
