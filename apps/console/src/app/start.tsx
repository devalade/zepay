import { tellScreen } from "@zepay/kit/parts/tell-screen"
import { Effect } from "effect"
import { StrictMode } from "react"
import type { ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { demoRequested, openSession } from "#data/session.ts"
import type { Session } from "#data/session.ts"
import { place } from "./place.ts"
import { SignIn } from "./SignIn.tsx"

/** The demo's records are only downloaded by those who ask for the demo. */
const openDemo = async (fresh: boolean): Promise<Session> => {
  const { demoSession, newDemoSession } = await import("#data/demo.ts")
  return Effect.runPromise(fresh ? newDemoSession : demoSession)
}

const signedOutScreen = async (search: URLSearchParams): Promise<ReactNode> => {
  if (window.location.pathname === "/docs/errors") {
    tellScreen("docs", "/docs/errors")
    const { ErrorDocs } = await import("./ErrorDocs.tsx")
    return <ErrorDocs asked={window.location.hash.slice(1)} />
  }
  tellScreen("login", "/login")
  return <SignIn linkInvalid={search.get("link") === "invalid"} />
}

const screenFor = async (search: URLSearchParams): Promise<ReactNode> => {
  const session = demoRequested(search, import.meta.env.VITE_ZEPAY_MOCK) ? await openDemo(search.get("mock") === "new") : await Effect.runPromise(openSession(place))
  if (session === undefined) {
    return signedOutScreen(search)
  }
  const { consoleFor } = await import("./Console.tsx")
  return consoleFor(session)
}

/** The login page never waits for the network. Someone already signed in goes on to the console. */
const openLogin = async (draw: (screen: ReactNode) => void): Promise<void> => {
  draw(<SignIn linkInvalid={false} />)
  if ((await Effect.runPromise(openSession(place))) !== undefined) {
    window.location.replace("/?console")
    return
  }
  tellScreen("login", "/login")
}

export const start = async (root: HTMLElement): Promise<void> => {
  // The demo's short address. Every link inside it then keeps `mock`.
  if (window.location.pathname === "/demo") {
    window.history.replaceState(null, "", "/?mock=1")
  }
  const { pathname, search } = window.location
  const asked = new URLSearchParams(search)
  const app = createRoot(root)
  const draw = (screen: ReactNode) => app.render(<StrictMode>{screen}</StrictMode>)
  if (pathname === "/login") {
    await openLogin(draw)
    return
  }
  if (asked.has("console")) {
    window.history.replaceState(null, "", pathname)
  }
  draw(await screenFor(asked))
}
