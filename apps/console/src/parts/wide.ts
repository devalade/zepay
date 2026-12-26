import { useSyncExternalStore } from "react"

/** True while the window is at least this many pixels wide. */
export const useWide = (width: number): boolean => {
  const query = `(min-width: ${width}px)`
  return useSyncExternalStore(
    (changed) => {
      const media = matchMedia(query)
      media.addEventListener("change", changed)
      return () => media.removeEventListener("change", changed)
    },
    () => matchMedia(query).matches
  )
}
