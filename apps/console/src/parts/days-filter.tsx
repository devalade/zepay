import { Calendar03Icon } from "@hugeicons/core-free-icons"
import { Icon } from "@zepay/kit/parts/icon"
import { Button } from "@zepay/kit/ui/button"
import { Calendar } from "@zepay/kit/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@zepay/kit/ui/popover"
import { cn } from "cn"
import { useState } from "react"
import { dayKey } from "#domain/when.ts"

export interface Days {
  readonly from: string | undefined
  readonly to: string | undefined
}

export interface DaysFilterProps extends Days {
  readonly change: (days: Days) => void
}

const short = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" })
const dateOf = (day: string): Date => new Date(`${day}T00:00:00`)

const presetsOf = (now: Date): ReadonlyArray<Days & { readonly label: string }> => {
  const today = dayKey(now)
  return [
    { label: "Any day", from: undefined, to: undefined },
    { label: "Today", from: today, to: today },
    { label: "Last 7 days", from: dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)), to: today },
    { label: "This month", from: dayKey(new Date(now.getFullYear(), now.getMonth(), 1)), to: today },
    { label: "Last month", from: dayKey(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: dayKey(new Date(now.getFullYear(), now.getMonth(), 0)) }
  ]
}

const labelOf = ({ from, to }: Days, now: Date): string => {
  const preset = presetsOf(now).find((entry) => entry.from === from && entry.to === to)
  if (preset !== undefined) {
    return preset.label
  }
  const start = from === undefined ? undefined : short.format(dateOf(from))
  const end = to === undefined ? undefined : short.format(dateOf(to))
  return start === end ? (start ?? "Any day") : `${start ?? "Before"} – ${end ?? "today"}`
}

/** Common spans in one press, or any two days on the calendar. */
export const DaysFilter = ({ from, to, change }: DaysFilterProps) => {
  const [open, setOpen] = useState(false)
  const [now] = useState(() => new Date())
  // Only the first day is picked so far; the list changes when both are.
  const [first, setFirst] = useState<Date>()
  const range = first === undefined ? { from: from === undefined ? undefined : dateOf(from), to: to === undefined ? undefined : dateOf(to) } : { from: first, to: undefined }
  const pick = (days: Days) => {
    setFirst(undefined)
    setOpen(false)
    change(days)
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setFirst(undefined)
      }}
    >
      <PopoverTrigger render={<Button variant="outline" className={cn("shrink-0 px-3 font-normal", from === undefined && to === undefined && "text-muted-foreground")} />}>
        <Icon icon={Calendar03Icon} />
        {labelOf({ from, to }, now)}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto gap-0 p-0 sm:flex-row">
        <div className="flex w-60 flex-wrap gap-1 border-b p-2 sm:w-32 sm:flex-col sm:flex-nowrap sm:border-r sm:border-b-0">
          {presetsOf(now).map((preset) => (
            <Button key={preset.label} variant="ghost" size="sm" aria-pressed={preset.from === from && preset.to === to} className="justify-start aria-pressed:bg-accent aria-pressed:text-accent-foreground" onClick={() => pick({ from: preset.from, to: preset.to })}>
              {preset.label}
            </Button>
          ))}
        </div>
        <Calendar
          mode="range"
          weekStartsOn={1}
          selected={range}
          defaultMonth={range.from ?? now}
          disabled={{ after: now }}
          onDayClick={(day) => {
            if (first === undefined) {
              setFirst(day)
              return
            }
            const [start, end] = first <= day ? [first, day] : [day, first]
            pick({ from: dayKey(start), to: dayKey(end) })
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
