import { PauseIcon, PlayIcon } from "@hugeicons/core-free-icons"
import { Icon } from "@zepay/kit/parts/icon"
import { Button } from "@zepay/kit/ui/button"
import { useEffect, useRef, useState } from "react"

/** How much faster than their own timings the drawings play. */
export const pace = 1.15

const enoughInView = 0.4
const restMs = 2600 / pace
/** Longer after a choice of the visitor's own, so they can read what it did. */
const visitorRestMs = 8000

export const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

/**
 * Keeps a drawing playing for as long as somebody can see it. A visitor's own
 * choice plays out even while the loop is paused, then the loop goes on.
 */
export const useLoop = () => {
  const place = useRef<HTMLDivElement>(null)
  const [onScreen, setOnScreen] = useState(false)
  const [inView, setInView] = useState(false)
  const [paused, setPaused] = useState(false)
  const [byVisitor, setByVisitor] = useState(false)

  useEffect(() => {
    const drawing = place.current
    if (drawing === null) {
      return undefined
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const share = entries.at(-1)?.intersectionRatio ?? 0
        setOnScreen(share > 0)
        setInView(share >= enoughInView && !still())
      },
      { threshold: [0, 0.01, enoughInView] }
    )
    observer.observe(drawing)
    return () => observer.disconnect()
  }, [])

  return {
    place,
    byVisitor,
    setByVisitor,
    paused,
    /** What has started may move on. */
    moves: onScreen && (!paused || byVisitor),
    /** The next one may start by itself. */
    goesOn: inView && !paused,
    rest: byVisitor ? visitorRestMs : restMs,
    toggle: () => {
      setPaused(!paused)
      setByVisitor(false)
    }
  }
}

export const PauseButton = ({ paused, toggle }: { readonly paused: boolean; readonly toggle: () => void }) => {
  const name = paused ? "Play the animation" : "Pause the animation"
  return (
    <Button variant="ghost" size="icon-sm" aria-label={name} title={name} onClick={toggle} className="text-muted-foreground motion-reduce:hidden">
      <Icon icon={paused ? PlayIcon : PauseIcon} />
    </Button>
  )
}
