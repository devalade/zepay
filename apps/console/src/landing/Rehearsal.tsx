import { Tick02Icon } from "@hugeicons/core-free-icons"
import { Icon } from "@zepay/kit/parts/icon"
import { BrandMark } from "@zepay/kit/parts/marks"
import { Button } from "@zepay/kit/ui/button"
import { Switch } from "@zepay/kit/ui/switch"
import { cn } from "cn"
import { useEffect, useState } from "react"
import { pace, PauseButton, still, useLoop } from "./loop.tsx"
import { play, players, scenarioAt, standingOf, verdictOf } from "./play.ts"
import type { Answer, Moment, Standing } from "./play.ts"

const holdMs = { asking: 850, silent: 950, paid: 0 } as const satisfies Record<Answer, number>
const firstPlayMs = 1100
/** Long enough to see which switches moved. */
const leavingMs = 650

const standings = {
  waiting: "Next in line",
  asking: "Asked for the money",
  silent: "Did not answer",
  paid: "Took the payment",
  spared: "Not needed"
} as const satisfies Record<Standing, string>

const chipTone = {
  asking: "border-ring bg-background text-primary",
  silent: "border-destructive/40 bg-background text-destructive line-through",
  paid: "border-success/30 bg-background text-success-foreground"
} as const satisfies Record<Answer, string>

/** The money itself. It leaves the amount above and stops at the provider that has it. */
const Chip = ({ now }: { readonly now: Moment | undefined }) => (
  <span
    aria-hidden="true"
    className={cn(
      "tnum pointer-events-none absolute top-[calc(var(--row)/2-14px)] right-[60px] flex h-7 items-center gap-1 rounded-full border px-2.5 text-[12px] font-medium shadow-selected transition-[translate,opacity,color,border-color] duration-[435ms] ease-[cubic-bezier(0.77,0,0.175,1)]",
      now === undefined ? "border-border bg-background opacity-0" : chipTone[now.answer]
    )}
    style={{ translate: `0 calc(var(--row) * ${now?.player ?? -0.7})` }}
  >
    {now?.answer === "paid" ? <Icon icon={Tick02Icon} className="size-3.5" /> : null}
    XOF 5,000
  </span>
)

/** The visitor turns a provider off and watches the payment find the next one. */
export const Rehearsal = () => {
  const loop = useLoop()
  const [down, setDown] = useState(scenarioAt(0))
  const moments = play(down)
  // It is drawn finished, so the page tells its story before any script runs.
  const [reached, setReached] = useState(moments.length)
  /** How many scenarios have started by themselves. */
  const [round, setRound] = useState(0)
  /** The visitor is about to use a switch, so it must not move under them. */
  const [reaching, setReaching] = useState(false)
  const now = moments[Math.min(reached, moments.length) - 1]
  const verdict = verdictOf(moments, now)
  const over = reached >= moments.length
  const hold = (now === undefined ? leavingMs : holdMs[now.answer]) / pace
  const pause = round === 0 && !loop.byVisitor ? firstPlayMs : loop.rest

  useEffect(() => {
    if (over || !loop.moves) {
      return undefined
    }
    const timer = setTimeout(() => setReached(reached + 1), hold)
    return () => clearTimeout(timer)
  }, [reached, over, hold, loop.moves])

  const { goesOn, setByVisitor } = loop
  useEffect(() => {
    if (!over || !goesOn || reaching) {
      return undefined
    }
    const timer = setTimeout(() => {
      setByVisitor(false)
      setDown(scenarioAt(round))
      setRound(round + 1)
      setReached(0)
    }, pause)
    return () => clearTimeout(timer)
  }, [over, goesOn, reaching, pause, round, setByVisitor])

  const start = (next: ReadonlySet<string>) => {
    setByVisitor(true)
    setReached(still() ? play(next).length : 0)
  }
  const turn = (brand: string, works: boolean) => {
    const next = new Set(down)
    if (works) {
      next.delete(brand)
    } else {
      next.add(brand)
    }
    setDown(next)
    start(next)
  }

  return (
    <div ref={loop.place}>
      <p className="tnum flex items-baseline gap-2 font-display text-[60px] leading-none font-medium tracking-[-0.04em] md:text-[84px]">
        <span className="font-sans text-[17px] font-normal tracking-normal text-muted-foreground">XOF</span>5,000
      </p>
      <p aria-live={loop.byVisitor ? "polite" : "off"} className="mt-6 min-h-[56px] font-display text-[20px] leading-[1.25] font-medium tracking-[-0.02em] md:text-[24px]">
        <span className="block">{verdict.lead}</span>
        <span className="block text-faint">{verdict.rest}</span>
      </p>
      <ul className="relative mt-6 [--row:68px]">
        {players.map(({ brand, name }, player) => {
          const standing = standingOf(player, now)
          const quiet = standing === "silent" || standing === "spared" || standing === "waiting"
          return (
            <li key={brand} className="flex h-(--row) items-center gap-3 border-t">
              <BrandMark brand={brand} className={cn("size-9 rounded-[9px] transition-opacity duration-300", quiet && "opacity-55")} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{name}</span>
                <span
                  className={cn(
                    "block text-[13px] transition-colors duration-300",
                    standing === "silent" ? "text-destructive" : standing === "paid" ? "text-success-foreground" : "text-small"
                  )}
                >
                  {standings[standing]}
                </span>
              </span>
              <Switch
                aria-label={`${name} is working`}
                checked={!down.has(brand)}
                onCheckedChange={(works) => turn(brand, works)}
                onPointerEnter={() => setReaching(true)}
                onPointerLeave={() => setReaching(false)}
                onFocus={(event) => setReaching(event.currentTarget.matches(":focus-visible"))}
                onBlur={() => setReaching(false)}
              />
            </li>
          )
        })}
        <Chip now={now} />
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t pt-5">
        <p className="text-[13px] text-muted-foreground">Turn one off and see where the money goes.</p>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => start(down)}>
            Pay again
          </Button>
          <PauseButton paused={loop.paused} toggle={loop.toggle} />
        </div>
      </div>
    </div>
  )
}
