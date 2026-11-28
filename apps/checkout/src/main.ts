import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { Checkout } from "./Checkout.ts"

const root = document.getElementById("app")
if (root !== null) {
  Layer.launch(BrowserHost.mount(Checkout, {}, root)).pipe(Effect.runFork)
}
