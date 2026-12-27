import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider } from "@tanstack/react-router"
import { makeQueryClient } from "#data/client.ts"
import type { Session } from "#data/session.ts"
import { makeRouter } from "./router.tsx"
import { tellScreens } from "./tell-screens.ts"

/** Everything behind the sign-in, downloaded only by those who are signed in. */
export const consoleFor = (session: Session) => {
  const queries = makeQueryClient()
  const router = makeRouter({ session, queries })
  tellScreens(router, session.demo ? "demo" : "console")
  return (
    <QueryClientProvider client={queries}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}
