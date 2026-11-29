import { BrowserHost, BrowserRouter } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { Router } from "@effect/ui"
import "@fontsource-variable/inter"
import "@fontsource/instrument-serif/400.css"
import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { SignIn } from "./auth/SignIn.ts"
import { authSessionLayer } from "./auth/Session.ts"
import { readStoredKey } from "./auth/key.ts"
import { baseUrlOf, demoRequested, demoSource, liveSource } from "./sdk/source.ts"
import type { DataSource } from "./sdk/source.ts"
import "./styles.css"

const root = document.getElementById("app")

if (root !== null) {
  const search = new URLSearchParams(window.location.search)
  const baseUrl = baseUrlOf(import.meta.env.VITE_ZEPAY_BASE_URL)
  const wantsDemo = demoRequested(search, import.meta.env.VITE_ZEPAY_MOCK)

  // One session service for the screen being mounted. Signing in or out
  // reloads the page, so the key a client was built for never changes under a
  // running console.
  const session = authSessionLayer({
    baseUrl,
    storage: window.sessionStorage,
    leave: () => window.location.reload()
  })

  const consoleFor = (source: DataSource): Layer.Layer<never> =>
    BrowserHost.mount(App, Router.props(AppRoute).pipe(
      Effect.map((current) => ({
        route: current.route,
        dataSource: source.label,
        demo: wantsDemo,
        mode: source.mode,
        merchant: source.merchant
      }))
    ), root).pipe(
      Layer.provide([BrowserRouter.layer({ routes: AppRoute }), source.layer, session])
    )

  const key = readStoredKey(window.sessionStorage)
  const screen =
    wantsDemo
      ? consoleFor(demoSource())
      : key === undefined
        ? BrowserHost.mount(SignIn, {}, root).pipe(Layer.provide(session))
        : consoleFor(liveSource(baseUrl, key))

  Layer.launch(screen).pipe(Effect.runFork)
}
