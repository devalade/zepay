import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider } from "@tanstack/react-router"
import { Effect } from "effect"
import { StrictMode } from "react"
import type { ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { makeQueryClient } from "#data/client.ts"
import { demoRequested, openSession } from "#data/session.ts"
import type { Session } from "#data/session.ts"
import { ErrorDocs } from "./ErrorDocs.tsx"
import { place } from "./place.ts"
import { makeRouter } from "./router.tsx"
import { SignIn } from "./SignIn.tsx"

/** The demo's records are only downloaded by those who ask for the demo. */
const openDemo = async (fresh: boolean): Promise<Session> => {
  const { demoSession, newDemoSession } = await import("#data/demo.ts")
  return Effect.runPromise(fresh ? newDemoSession : demoSession)
}

const screenFor = async (search: URLSearchParams): Promise<ReactNode> => {
  const session = demoRequested(search, import.meta.env.VITE_ZEPAY_MOCK) ? await openDemo(search.get("mock") === "new") : await Effect.runPromise(openSession(place))
  if (session === undefined && window.location.pathname === "/docs/errors") {
    return <ErrorDocs asked={window.location.hash.slice(1)} />
  }
  if (session === undefined) {
    return <SignIn linkInvalid={search.get("link") === "invalid"} />
  }
  const queries = makeQueryClient()
  return (
    <QueryClientProvider client={queries}>
      <RouterProvider router={makeRouter({ session, queries })} />
    </QueryClientProvider>
  )
}

export const start = async (root: HTMLElement): Promise<void> => {
  const screen = await screenFor(new URLSearchParams(window.location.search))
  createRoot(root).render(<StrictMode>{screen}</StrictMode>)
}
