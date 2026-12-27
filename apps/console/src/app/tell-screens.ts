import type { Place } from "@zepay/kit/parts/tell-screen"
import { tellScreen } from "@zepay/kit/parts/tell-screen"
import type { makeRouter } from "./router.tsx"

/** Tells every page or record that opens. A filter or a search on the same page is not one. */
export const tellScreens = (router: ReturnType<typeof makeRouter>, place: Place): (() => void) => {
  let last: string | undefined
  return router.subscribe("onResolved", ({ toLocation }) => {
    const screen = router.state.matches.at(-1)?.fullPath
    if (screen !== undefined && toLocation.pathname !== last) {
      last = toLocation.pathname
      tellScreen(place, screen)
    }
  })
}
