import { CountryFlag, PayMark } from "@zepay/kit/parts/marks"
import { cn } from "cn"
import { useEffect, useRef, useState } from "react"
import { firstSale, lengthOf, poseAt, sales, takerOf, verdictOf } from "./route.ts"
import type { Run, Sale } from "./route.ts"
import { Sorter } from "./Sorter.tsx"

const firstRun: Run = { sale: firstSale, taker: takerOf(firstSale, 0), before: undefined }
const longestFrameMs = 50
const enoughInView = 0.4

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

/** The visitor sends a payment and watches it reach a provider that can take it. */
export const Routing = () => {
  const [run, setRun] = useState(firstRun)
  // It is drawn finished, so the page shows its answer before any script runs.
  const [ms, setMs] = useState(lengthOf(firstRun))
  const [turns, setTurns] = useState<ReadonlyMap<Sale, number>>(new Map([[firstSale, 0]]))
  const [onScreen, setOnScreen] = useState(false)
  const figure = useRef<HTMLDivElement>(null)
  const played = useRef(false)

  const moving = ms < lengthOf(run)
  const verdict = verdictOf(run, ms)

  useEffect(() => {
    const place = figure.current
    if (place === null) {
      return undefined
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const share = entries.at(-1)?.intersectionRatio ?? 0
        setOnScreen(share > 0)
        if (share >= enoughInView && !played.current && !still()) {
          played.current = true
          setRun((shown) => ({ ...shown, before: { sale: shown.sale, pose: poseAt(shown, lengthOf(shown)) } }))
          setMs(0)
        }
      },
      { threshold: [0, 0.01, enoughInView] }
    )
    observer.observe(place)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!onScreen || !moving) {
      return undefined
    }
    let last: number | undefined
    const step = (now: number) => {
      const passed = last === undefined ? 0 : Math.min(now - last, longestFrameMs)
      last = now
      setMs((at) => at + passed)
      frame = requestAnimationFrame(step)
    }
    let frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [onScreen, moving])

  const send = (sale: Sale) => {
    const before = turns.get(sale)
    const turn = before === undefined ? 0 : before + 1
    const next: Run = { sale, taker: takerOf(sale, turn), before: { sale: run.sale, pose: poseAt(run, ms) } }
    played.current = true
    setTurns(new Map(turns).set(sale, turn))
    setRun(next)
    setMs(still() ? lengthOf(next) : 0)
  }

  return (
    <>
      <div ref={figure} className="-mx-1 mt-8 md:mx-auto md:max-w-[640px] lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0 lg:w-full lg:max-w-[820px]">
        <Sorter run={run} ms={ms} />
      </div>
      <div className="px-2 pb-5 md:px-0 md:pb-12 lg:self-end lg:pt-10 lg:pb-20">
        <p aria-live="polite" className="mt-4 min-h-[50px] font-display text-[20px] leading-[1.25] font-medium tracking-[-0.02em] md:mt-8 md:min-h-[60px] md:text-[24px] lg:mt-0">
          <span className="block">{verdict.lead}</span>
          <span className="block text-faint">{verdict.rest}</span>
        </p>
        <ul aria-label="Send a payment" className="mt-5 grid grid-cols-2 gap-2 md:mt-6 md:grid-cols-4 lg:max-w-[440px] lg:grid-cols-2">
          {sales.map((sale) => (
            <li key={sale.currency}>
              <button
                type="button"
                aria-pressed={sale === run.sale}
                onClick={() => send(sale)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-lg border bg-background px-3 py-2.5 text-left outline-none transition-[scale,border-color,background-color] duration-150 ease-out hover:bg-foreground/3 focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.97]",
                  sale === run.sale && "border-primary bg-accent hover:bg-accent"
                )}
              >
                <PayMark id={sale.mark} className="size-8 rounded-[8px]" />
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 font-medium">
                    {sale.name}
                    <CountryFlag country={sale.country} />
                  </span>
                  <span className="tnum block text-[13px] whitespace-nowrap text-muted-foreground">
                    {sale.currency} {sale.amount}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}
