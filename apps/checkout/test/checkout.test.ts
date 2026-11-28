// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Checkout } from "../src/Checkout.ts"

const heading = HtmlLocator.role("heading", { name: "Zepay checkout" })
const status = HtmlLocator.role("status")

it.effect("starts a payment when Pay is clicked", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(Checkout, {})

    scene
      .expect(heading).toExist()
      .expect(status).toHaveText("Ready")
      .click(HtmlLocator.role("button", { name: "Pay" }))
      .expect(status).toHaveText("Preparing payment")
  })
)
