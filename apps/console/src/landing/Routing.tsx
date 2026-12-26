import { CountryFlag, PayMark } from "@zepay/kit/parts/marks"
import { cn } from "cn"
import { useEffect, useEffectEvent, useState } from "react"
import { PauseButton, still, useLoop } from "./loop.tsx"
import { firstSale, lengthOf, poseAt, saleAfter, sales, takerOf, verdictOf } from "./route.ts"
import type { Run, Sale } from "./route.ts"
import { Sorter } from "./Sorter.tsx"

const firstRun: Run = { sale: firstSale, taker: takerOf(firstSale, 0), before: undefined }
const longestFrameMs = 50

/** The visitor sends a payment and watches it reach a provider that can take it. */
export const Routing = () => {
  const [run, setRun] = useState(firstRun)
  // It is drawn finished, so the page shows its answer before any script runs.
  const [ms, setMs] = useState(lengthOf(firstRun))
  const [turns, setTurns] = useState<ReadonlyMap<Sale, number>>(new Map([[firstSale, 0]]))
  const loop = useLoop()
  const [played, setPlayed] = useState(false)

  const moving = ms < lengthOf(run)
  const verdict = verdictOf(run, ms)

  useEffect(() => {
    if (!loop.moves || !moving) {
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
  }, [loop.moves, moving])

  const send = (sale: Sale, turn: number) => {
    const next: Run = { sale, taker: takerOf(sale, turn), before: { sale: run.sale, pose: poseAt(run, ms) } }
    setPlayed(true)
    setTurns(new Map(turns).set(sale, turn))
    setRun(next)
    setMs(still() ? lengthOf(next) : 0)
  }
  const nextTurnOf = (sale: Sale): number => (turns.get(sale) ?? -1) + 1

  const goOn = useEffectEvent(() => {
    loop.setByVisitor(false)
    if (played) {
      const sale = saleAfter(run.sale)
      send(sale, nextTurnOf(sale))
    } else {
      send(firstSale, 0)
    }
  })
  const pause = played ? loop.rest : 0
  useEffect(() => {
    if (moving || !loop.goesOn) {
      return undefined
    }
    const timer = setTimeout(goOn, pause)
    return () => clearTimeout(timer)
  }, [moving, loop.goesOn, pause])

  const choose = (sale: Sale) => {
    loop.setByVisitor(true)
    send(sale, nextTurnOf(sale))
  }

  return (
    <>
      <div ref={loop.place} className="-mx-1 mt-8 md:mx-auto md:max-w-[640px] lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0 lg:w-full lg:max-w-[820px]">
        <Sorter run={run} ms={ms} />
      </div>
      <div className="px-2 pb-5 md:px-0 md:pb-12 lg:self-end lg:pt-10 lg:pb-20">
        <div className="mt-4 flex items-start justify-between gap-4 md:mt-8 lg:mt-0 lg:max-w-[440px]">
          <p aria-live={loop.byVisitor ? "polite" : "off"} className="min-h-[50px] font-display text-[20px] leading-[1.25] font-medium tracking-[-0.02em] md:min-h-[60px] md:text-[24px]">
            <span className="block">{verdict.lead}</span>
            <span className="block text-faint">{verdict.rest}</span>
          </p>
          <PauseButton paused={loop.paused} toggle={loop.toggle} />
        </div>
        <ul aria-label="Send a payment" className="mt-5 grid grid-cols-2 gap-2 md:mt-6 md:grid-cols-4 lg:max-w-[440px] lg:grid-cols-2">
          {sales.map((sale) => (
            <li key={sale.currency}>
              <button
                type="button"
                aria-pressed={sale === run.sale}
                onClick={() => choose(sale)}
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
