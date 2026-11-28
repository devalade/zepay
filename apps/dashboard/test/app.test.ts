// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { App } from "../src/App.ts"

const heading = HtmlLocator.role("heading", { name: "Zepay" })
const clicks = HtmlLocator.role("status")

it.effect("renders the console and counts clicks", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(App, {})

    scene
      .expect(heading).toExist()
      .expect(clicks).toHaveText("0")
      .click(HtmlLocator.role("button", { name: "Count" }))
      .expect(clicks).toHaveText("1")
      .click(HtmlLocator.role("button", { name: "Reset" }))
      .expect(clicks).toHaveText("0")
  })
)
