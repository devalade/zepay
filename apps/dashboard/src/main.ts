import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { App } from "./App.ts"

const root = document.getElementById("app")
if (root !== null) {
  Layer.launch(BrowserHost.mount(App, {}, root)).pipe(Effect.runFork)
}
