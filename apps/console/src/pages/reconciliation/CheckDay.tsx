import { Calendar03Icon } from "@hugeicons/core-free-icons"
import { Icon } from "@zepay/kit/parts/icon"
import { Button } from "@zepay/kit/ui/button"
import { Calendar } from "@zepay/kit/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@zepay/kit/ui/popover"
import { toast } from "@zepay/kit/ui/sonner"
import { Spinner } from "@zepay/kit/ui/spinner"
import { useState } from "react"
import { useWrite } from "#data/client.ts"
import { dayKey, dayNamedWithin } from "#domain/when.ts"
import { Failure } from "#parts/failure.tsx"

/** Compares one past day again, with every provider. Picking the day starts it. */
export const CheckDay = ({ started }: { readonly started: () => void }) => {
  const [open, setOpen] = useState(false)
  const [yesterday] = useState(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  })
  const check = useWrite((zepay, day: string) => zepay.reconciliation.start({ date: day }), ["reconciliation"])
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        check.reset()
      }}
    >
      <PopoverTrigger render={<Button variant="outline" />}>
        {check.isPending ? <Spinner /> : <Icon icon={Calendar03Icon} />}
        Check a day
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto gap-0 p-0">
        <Calendar
          mode="single"
          weekStartsOn={1}
          defaultMonth={yesterday}
          disabled={check.isPending ? true : { after: yesterday }}
          onDayClick={(picked) => {
            const day = dayKey(picked)
            check.mutate(day, {
              onSuccess: () => {
                setOpen(false)
                toast.success(`Checking ${dayNamedWithin(day)}`)
                started()
              }
            })
          }}
        />
        {check.error === null ? null : <Failure failure={check.error} className="m-3 max-w-60" />}
      </PopoverContent>
    </Popover>
  )
}
