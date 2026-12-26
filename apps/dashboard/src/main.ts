import { BrowserHost, BrowserRouter } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { Router } from "@effect/ui"
import { makeZepayClient } from "@zepay/sdk"
import "@fontsource-variable/inter"
import "@fontsource/instrument-serif/400.css"
import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { SignIn } from "./auth/SignIn.ts"
import { authSessionLayer } from "./auth/Session.ts"
import { readStoredKey, keyHint } from "./auth/key.ts"
import { baseUrlOf, demoRequested, demoSource, liveSource, withMock } from "./sdk/source.ts"
import type { DataSource } from "./sdk/source.ts"
import "@zepay/ui/tokens.css"
import "./styles.css"

const launch = (screen: Layer.Layer<never>): void => {
  Layer.launch(screen).pipe(Effect.runFork)
}

const demoUrl = (url: string | URL | null | undefined) =>
  typeof url === "string" ? withMock(url) : url

// The router reads `pushState` and `replaceState` from this object on every
// write, so wrapping them covers links, the palette and filter changes. Back and
// forward return to entries that were written this way.
const keepDemoInAddress = (history: History): void => {
  const push = history.pushState.bind(history)
  const replace = history.replaceState.bind(history)
  history.pushState = (state, unused, url) => push(state, unused, demoUrl(url))
  history.replaceState = (state, unused, url) => replace(state, unused, demoUrl(url))
}

const root = document.getElementById("app")

if (root !== null) {
  const search = new URLSearchParams(window.location.search)
  const baseUrl = baseUrlOf(import.meta.env.VITE_ZEPAY_BASE_URL)
  const wantsDemo = demoRequested(search, import.meta.env.VITE_ZEPAY_MOCK)

  const demoInAddress = search.has("mock")
  if (demoInAddress) {
    keepDemoInAddress(window.history)
  }

  // One session service for the screen being mounted. Signing in or out
  // reloads the page, so the key a client was built for never changes under a
  // running console.
  const session = authSessionLayer({
    baseUrl,
    storage: window.sessionStorage,
    // A reload would keep `mock=1`, so signing out of that demo goes to "/".
    leave: () => (demoInAddress ? window.location.assign("/") : window.location.reload())
  })

  const consoleFor = (source: DataSource): Layer.Layer<never> =>
    BrowserHost.mount(App, Router.props(AppRoute).pipe(
      Effect.map((current) => ({
        route: current.route,
        dataSource: source.label,
        demo: wantsDemo,
        mode: source.mode,
        merchant: source.merchant,
        merchantId: source.merchantId,
        country: source.country,
        keyHint: source.keyHint,
        emailSession: source.emailSession
      }))
    ), root).pipe(
      Layer.provide([BrowserRouter.layer({ routes: AppRoute }), source.layer, session])
    )

  const key = readStoredKey(window.sessionStorage)
  const signInScreen = (): Layer.Layer<never> =>
    BrowserHost.mount(SignIn, { linkInvalid: search.get("link") === "invalid" }, root).pipe(
      Layer.provide(session)
    )

  if (wantsDemo) {
    launch(consoleFor(demoSource()))
  } else if (key !== undefined) {
    // The console asks the API who the key belongs to before it paints, so the
    // greeting, the avatar initials and the Test/Live badge are the merchant's
    // own name and the key's real mode. A failed read falls back to sign-in
    // instead of greeting a merchant the console cannot name.
    const source = await Effect.runPromise(
      Effect.gen(function* () {
        const client = yield* makeZepayClient({ baseUrl, apiKey: key })
        return liveSource(baseUrl, key, yield* client.merchant.get(), keyHint(key))
      }).pipe(Effect.orElseSucceed(() => undefined))
    )
    launch(source === undefined ? signInScreen() : consoleFor(source))
  } else {
    // No key in this tab: an email sign-in may still have left a session
    // cookie, and the same read proves it before the console paints.
    const source = await Effect.runPromise(
      Effect.gen(function* () {
        const client = yield* makeZepayClient({ baseUrl, credentials: "include" })
        return liveSource(baseUrl, undefined, yield* client.merchant.get(), "Signed in by email")
      }).pipe(Effect.orElseSucceed(() => undefined))
    )
    launch(source === undefined ? signInScreen() : consoleFor(source))
  }
}
