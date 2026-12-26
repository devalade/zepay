import { ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"
import type { AnalyticsOverview } from "@zepay/api-spec"
import { formatMoney, makeMoney } from "@zepay/domain"
import type { CurrencyCode } from "@zepay/domain"
import { Amount } from "@zepay/kit/parts/amount"
import { Headline } from "@zepay/kit/parts/headline"
import { Icon } from "@zepay/kit/parts/icon"
import { CurrencyMark, MethodMark, PayMark } from "@zepay/kit/parts/marks"
import { Tabs, TabsList, TabsTrigger } from "@zepay/kit/ui/tabs"
import { DateTime } from "effect"
import { useState } from "react"
import { useRead } from "#data/client.ts"
import { statusOf, titleOf } from "#domain/payment.ts"
import { dayKey, monthStart } from "#domain/when.ts"
import { count, methodName } from "#domain/words.ts"
import { Failure } from "#parts/failure.tsx"
import { LoadingRows } from "#parts/loading.tsx"
import { PaymentRow, paymentRow } from "#parts/payment-row.tsx"
import { cn } from "cn"
import { DayChart } from "./DayChart.tsx"
import { StartList, useStart } from "./Start.tsx"
import type { DayMoney } from "./DayChart.tsx"

/** Every day of the month so far, with nothing on the days nobody paid. */
export const daysOf = (overview: AnalyticsOverview, currency: CurrencyCode, now: Date): ReadonlyArray<DayMoney> => {
  const start = monthStart(now)
  const rows = overview.byDay.filter((row) => row.volume.currency === currency)
  return Array.from({ length: now.getDate() }, (_, index) => {
    const date = new Date(start.getFullYear(), start.getMonth(), index + 1)
    const key = dayKey(date)
    // Days are counted in UTC, so the first and last can hold a few hours of their neighbours.
    const mine = rows.filter((row) => (index === 0 ? row.day <= key : index === now.getDate() - 1 ? row.day >= key : row.day === key))
    return {
      date,
      volume: mine.reduce((sum, row) => sum + row.volume.amount, 0n),
      payments: mine.reduce((sum, row) => sum + row.payments, 0)
    }
  })
}

/** The currencies money came in, the busiest first. */
export const currenciesOf = (overview: AnalyticsOverview): ReadonlyArray<CurrencyCode> => {
  const payments = new Map<CurrencyCode, number>()
  for (const row of overview.byDay) {
    payments.set(row.volume.currency, (payments.get(row.volume.currency) ?? 0) + row.payments)
  }
  return [...payments].toSorted((left, right) => right[1] - left[1]).map(([currency]) => currency)
}

const NeedsYou = () => {
  const waiting = useRead(["payments", "list", "needs_you", 5], (zepay) => zepay.payments.list({ group: "needs_you", limit: 5 }))
  if (waiting.data === undefined || waiting.data.data.length === 0) {
    return null
  }
  return (
    <section className="mb-9">
      <h2 className="mb-2 text-[13px] font-medium">Needs you</h2>
      <ul>
        {waiting.data.data.map((payment) => (
          <li key={payment.id}>
            <Link to="/payments/$id" params={{ id: payment.id }} search={{ group: "needs_you" }} className={cn(paymentRow, "group py-3")}>
              <MethodMark method={payment.paymentMethod} className="size-7 rounded-lg" />
              <span className="min-w-0">
                <span className="block truncate font-medium">{titleOf(payment)}</span>
                <span className="block text-[13px] text-pretty text-muted-foreground">{statusOf(payment).why}</span>
              </span>
              <span className="flex items-center gap-3">
                <Amount money={payment.amount} />
                <Icon icon={ArrowRight01Icon} className="text-faint transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

const Latest = () => {
  const latest = useRead(["payments", "list", "latest", 6], (zepay) => zepay.payments.list({ limit: 6 }))
  return (
    <section>
      <h2 className="mb-2 text-[13px] font-medium">Latest payments</h2>
      {latest.data === undefined ? (
        latest.error === null ? <LoadingRows /> : <Failure failure={latest.error} again={() => void latest.refetch()} />
      ) : (
        <ul>
          {latest.data.data.map((payment) => (
            <li key={payment.id}>
              <Link to="/payments/$id" params={{ id: payment.id }} className={paymentRow}>
                <PaymentRow payment={payment} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const HowShoppersPaid = ({ overview, currency }: { readonly overview: AnalyticsOverview; readonly currency: CurrencyCode }) => {
  const rows = overview.byMethod
    .filter((row) => row.volume.currency === currency)
    .toSorted((left, right) => Number(right.volume.amount - left.volume.amount))
  const best = rows[0]?.volume.amount ?? 1n
  return rows.length === 0 ? null : (
    <section>
      <h2 className="mb-3 text-[13px] font-medium">How shoppers paid</h2>
      <ul className="space-y-3.5">
        {rows.map((row) => (
          <li key={row.method}>
            <div className="mb-1.5 flex items-center gap-2">
              <PayMark id={row.method} />
              <span>{methodName(row.method)}</span>
              <Amount money={row.volume} className="ml-auto" />
            </div>
            <div className="h-1.5 rounded-full bg-muted">
              <div className="h-full min-w-1 rounded-full bg-primary" style={{ width: `${Number((row.volume.amount * 1000n) / best) / 10}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

export const Home = () => {
  const [now] = useState(() => new Date())
  const [picked, setPicked] = useState<CurrencyCode>()
  const from = DateTime.fromDateUnsafe(monthStart(now))
  const month = useRead(["analytics", "month", dayKey(monthStart(now))], (zepay) => zepay.analytics.overview({ from }))
  const counts = useRead(["payments", "counts"], (zepay) => zepay.payments.counts())
  const start = useStart(counts.data)
  const currencies = month.data === undefined ? [] : currenciesOf(month.data)
  const currency = picked ?? currencies[0]
  const waiting = counts.data?.needsYou ?? 0
  const rest = counts.data === undefined ? "\u00a0" : waiting === 0 ? "Nothing needs you." : `${count(waiting, "payment")} ${waiting === 1 ? "needs" : "need"} you.`

  if (month.data === undefined || start === "loading") {
    return month.error === null ? (
      <Headline lead={"\u00a0"} rest={"\u00a0"} />
    ) : (
      <>
        <Headline lead="Home" />
        <Failure failure={month.error} again={() => void month.refetch()} className="mx-5 md:mx-8" />
      </>
    )
  }

  if (start !== undefined && !start.paid) {
    return (
      <div data-scroll-restoration-id="home" className="h-full overflow-y-auto overscroll-contain pb-10">
        <Headline lead="Let’s make your first sale." rest={`${count(start.left, "step")} left.`} />
        <StartList start={start} />
      </div>
    )
  }

  const days = currency === undefined ? [] : daysOf(month.data, currency, now)
  const total = days.reduce((sum, day) => sum + day.volume, 0n)
  return (
    <div data-scroll-restoration-id="home" className="h-full overflow-y-auto overscroll-contain pb-10">
      <Headline
        lead={currency === undefined ? "No money yet this month." : `${formatMoney(makeMoney(total, currency))} came in this month.`}
        rest={rest}
      >
        {currencies.length < 2 ? null : (
          <Tabs value={currency} onValueChange={(value: CurrencyCode) => setPicked(value)}>
            <TabsList aria-label="Currency">
              {currencies.map((code) => (
                <TabsTrigger key={code} value={code} className="gap-1.5 px-2.5 text-[13px]">
                  <CurrencyMark currency={code} />
                  {code}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        )}
      </Headline>
      {start === undefined || start.left === 0 ? null : (
        <section className="mb-9" aria-label="Before you sell for real">
          <StartList start={start} />
        </section>
      )}
      {currency === undefined ? null : <DayChart days={days} currency={currency} />}
      <div className="mt-9 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-9 px-5 md:px-8 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div>
          <NeedsYou />
          <Latest />
        </div>
        {currency === undefined ? null : <HowShoppersPaid overview={month.data} currency={currency} />}
      </div>
    </div>
  )
}
