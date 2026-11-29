import { BrowserHost, BrowserRouter } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { Router } from "@effect/ui"
import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { dataSource } from "./sdk/source.ts"
import "./styles.css"

const root = document.getElementById("app")

if (root !== null) {
  const props = Router.props(AppRoute).pipe(
    Effect.map((current) => ({ route: current.route, dataSource: dataSource.label }))
  )

  const Main = BrowserHost.mount(App, props, root).pipe(
    Layer.provide([BrowserRouter.layer({ routes: AppRoute }), dataSource.layer])
  )

  Layer.launch(Main).pipe(Effect.runFork)
}
