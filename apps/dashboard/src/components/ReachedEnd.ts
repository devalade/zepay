import { Mount } from "@effect/ui"
import { Effect, Queue, Stream } from "effect"

// The sentinel sits under the last row. It asks for the next page as soon as
// it comes within a screen of the viewport, so the list grows while scrolling.
export const ReachedEnd = Mount.makeStream(
  "ReachedEnd",
  {},
  (node: HTMLElement) =>
    Stream.callback<null>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          if (typeof IntersectionObserver === "undefined") {
            return undefined
          }
          const observer = new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) {
                Queue.offerUnsafe(queue, null)
              }
            },
            { rootMargin: "240px 0px" }
          )
          observer.observe(node)
          return observer
        }),
        (observer) => Effect.sync(() => observer?.disconnect())
      )
    )
)
