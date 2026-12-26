import { createMemoryHistory, RouterProvider } from "@tanstack/react-router"
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Effect } from "effect"
import { afterEach } from "vitest"
import { makeRouter } from "#app/router.tsx"
import { makeQueryClient } from "#data/client.ts"
import { demoSession, newDemoSession } from "#data/session.ts"

afterEach(cleanup)

/** Opens the console at an address, with the demo's records. */
export const openAt = async (address: string) => {
  const session = await Effect.runPromise(address.includes("mock=new") ? newDemoSession : demoSession)
  const queries = makeQueryClient()
  const router = makeRouter({ session, queries }, createMemoryHistory({ initialEntries: [address] }))
  render(
    <QueryClientProvider client={queries}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return { router, user: userEvent.setup() }
}
