import { Effect } from "effect"
import { signOut } from "#data/session.ts"
import { place } from "./place.ts"

/** Ends the session and starts again from the front door. */
export const leave = (): void => {
  void Effect.runPromise(signOut(place)).then(() => window.location.assign("/"))
}
