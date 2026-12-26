import type { CurrencyCode } from "@zepay/domain"
import { formatMoney, fromMinor, makeMoney } from "@zepay/domain"
import { cn } from "cn"
import { useState } from "react"
import { count } from "#domain/words.ts"

export interface DayMoney {
  readonly date: Date
  readonly volume: bigint
  readonly payments: number
}

export interface DayChartProps {
  readonly days: ReadonlyArray<DayMoney>
  readonly currency: CurrencyCode
}

const label = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" })
const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })

/** The next round number above a value: 1, 2, 2.5 or 5 times a power of ten. */
export const roundTop = (value: number): number => {
  if (value <= 0) {
    return 1
  }
  const power = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 2.5, 5, 10].find((candidate) => candidate * power >= value) ?? 10
  return step * power
}

/** Money in per day, one bar a day. Point at a bar, tap it or tab to it to read it. */
export const DayChart = ({ days, currency }: DayChartProps) => {
  const [at, setAt] = useState<number>()
  const major = (minor: bigint) => Number(fromMinor(minor, currency))
  const top = roundTop(Math.max(...days.map((day) => major(day.volume))))
  const shown = at === undefined ? undefined : days[at]
  return (
    <figure className="px-5 md:px-8">
      <figcaption className="mb-3 flex h-5 items-baseline gap-2 text-[13px] text-muted-foreground" aria-live="polite">
        {shown === undefined ? (
          "Money in, per day"
        ) : (
          <>
            <span>{label.format(shown.date)}</span>
            <span className="tnum font-medium text-foreground">{formatMoney(makeMoney(shown.volume, currency))}</span>
            <span>{count(shown.payments, "payment")}</span>
          </>
        )}
      </figcaption>
      <div className="relative h-40 md:h-48" onPointerLeave={() => setAt(undefined)}>
        {[1, 0.5].map((part) => (
          <div key={part} className="absolute inset-x-0 border-t" style={{ bottom: `${part * 100}%` }}>
            <span className="tnum absolute right-0 -translate-y-full text-[11px] text-small">{short.format(top * part)}</span>
          </div>
        ))}
        <div className="absolute inset-0 flex items-end border-b pr-9">
          {days.map((day, index) => (
            <button
              key={day.date.getTime()}
              type="button"
              aria-label={`${label.format(day.date)}: ${formatMoney(makeMoney(day.volume, currency))}, ${count(day.payments, "payment")}`}
              onPointerEnter={() => setAt(index)}
              onClick={() => setAt(index)}
              onFocus={() => setAt(index)}
              onBlur={() => setAt(undefined)}
              className="group flex h-full flex-1 items-end justify-center px-px outline-none"
            >
              <span
                style={{ height: `${(major(day.volume) / top) * 100}%` }}
                className={cn(
                  "w-full max-w-5 rounded-t-[4px] bg-primary transition-opacity duration-150 group-focus-visible:ring-3 group-focus-visible:ring-ring/50",
                  day.volume > 0n && "min-h-[3px]",
                  at !== undefined && at !== index && "opacity-30"
                )}
              />
            </button>
          ))}
        </div>
      </div>
      <div className="mt-1.5 flex justify-between pr-9 text-[11px] text-small">
        <span>{days[0] === undefined ? "" : label.format(days[0].date).replace(/^\w+,? /u, "")}</span>
        <span>Today</span>
      </div>
    </figure>
  )
}
