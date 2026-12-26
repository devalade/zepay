import { Cancel01Icon, Search01Icon } from "@hugeicons/core-free-icons"
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router"
import { PaymentMethodFilter } from "@zepay/api-spec"
import type { PaymentCounts, PaymentStatusGroup } from "@zepay/api-spec"
import { PaymentId } from "@zepay/domain"
import { Amount } from "@zepay/kit/parts/amount"
import { Headline } from "@zepay/kit/parts/headline"
import { Icon } from "@zepay/kit/parts/icon"
import { MethodMark, PayMark } from "@zepay/kit/parts/marks"
import { Button } from "@zepay/kit/ui/button"
import { Input } from "@zepay/kit/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@zepay/kit/ui/select"
import { Tabs, TabsList, TabsTrigger } from "@zepay/kit/ui/tabs"
import { cn } from "cn"
import { useCallback, useEffect, useMemo, useState } from "react"
import { known } from "#app/search.ts"
import { usePages, useRead } from "#data/client.ts"
import { statusOf, subtitleOf, titleOf } from "#domain/payment.ts"
import { dayOf, whenOf } from "#domain/when.ts"
import { count, methodName } from "#domain/words.ts"
import { Beside } from "#parts/beside.tsx"
import { DaysFilter } from "#parts/days-filter.tsx"
import { Empty, Failure } from "#parts/failure.tsx"
import { LoadingRows, More } from "#parts/loading.tsx"
import { MethodName } from "#parts/payment-row.tsx"
import { Status } from "#parts/status.tsx"
import { countsQueryOf, listQueryOf } from "./filters.ts"
import type { PaymentsSearch } from "./filters.ts"
import { PaymentDetail } from "./PaymentDetail.tsx"

interface GroupTab {
  readonly group: PaymentStatusGroup | undefined
  readonly label: string
  readonly count: (counts: PaymentCounts) => number
}

const tabs: ReadonlyArray<GroupTab> = [
  { group: undefined, label: "All", count: (counts) => counts.all },
  { group: "needs_you", label: "Needs you", count: (counts) => counts.needsYou },
  { group: "waiting", label: "Waiting", count: (counts) => counts.waiting },
  { group: "declined", label: "Declined", count: (counts) => counts.declined },
  { group: "failed", label: "Failed", count: (counts) => counts.failed },
  { group: "refunded", label: "Refunded", count: (counts) => counts.refunded },
  { group: "canceled", label: "Canceled", count: (counts) => counts.canceled }
]

const anyMethod = "any"
const methodItems = [
  { value: anyMethod, label: "Any method" },
  ...PaymentMethodFilter.literals.map((id) => ({ value: id, label: methodName(id) }))
]

const paymentIdOf = known(PaymentId)

const methodFilterOf = known(PaymentMethodFilter)

/** Typing stays instant; the list follows once the words settle. */
const useTyped = (value: string, change: (words: string) => void) => {
  const [typed, setTyped] = useState(value)
  const [last, setLast] = useState(value)
  if (value !== last) {
    setLast(value)
    setTyped(value)
  }
  useEffect(() => {
    if (typed.trim() === value.trim()) {
      return undefined
    }
    const timer = setTimeout(() => change(typed.trim()), 200)
    return () => clearTimeout(timer)
  }, [typed, value, change])
  return [typed, setTyped] as const
}

const isNarrowed = ({ q, method, currency, account, from, to }: PaymentsSearch): boolean =>
  [q, method, currency, account, from, to].some((value) => value !== undefined)

export const Payments = () => {
  const search = useSearch({ from: "/payments" })
  const params = useParams({ strict: false })
  const openId = paymentIdOf(params.id)
  const navigate = useNavigate()
  const { group, method, currency, account, from, to } = search

  const filter = useCallback(
    (change: PaymentsSearch) => {
      void navigate({ to: ".", search: (current) => ({ ...current, ...change }), replace: true })
    },
    [navigate]
  )
  const go = useCallback(
    (next: PaymentId | undefined) => {
      // Walking from one record to the next is one step back, not many.
      void navigate(
        next === undefined
          ? { to: "/payments", search: (current) => current }
          : { to: "/payments/$id", params: { id: next }, search: (current) => current, replace: openId !== undefined }
      )
    },
    [navigate, openId]
  )
  const [typed, setTyped] = useTyped(search.q ?? "", useCallback((words: string) => filter({ q: words === "" ? undefined : words }), [filter]))

  const filters = [method, currency, account, from, to]
  const counts = useRead(["payments", "counts", ...filters], (zepay) => zepay.payments.counts(countsQueryOf(search)))
  const pages = usePages(["payments", "list", group, search.q, ...filters], (zepay, cursor) => zepay.payments.list({ ...listQueryOf(search), ...cursor }))
  const accounts = useRead(["connectors"], (zepay) => zepay.connectorAccounts.list(), { enabled: account !== undefined })
  const rows = useMemo(() => pages.data?.pages.flatMap((page) => page.data) ?? [], [pages.data])
  const ids = useMemo(() => rows.map((payment) => payment.id), [rows])
  const { fetchNextPage } = pages
  const loadMore = useCallback(() => {
    void fetchNextPage()
  }, [fetchNextPage])
  const shownTabs = tabs.filter((tab) => tab.group === undefined || tab.group === group || (counts.data !== undefined && tab.count(counts.data) > 0))
  const waiting = counts.data?.needsYou ?? 0
  const account_ = accounts.data?.data.find((entry) => entry.id === account)

  return (
    <Beside label="Payment" openId={openId} ids={ids} go={go} detail={(id, close) => <PaymentDetail key={id} id={id} close={close} />}>
      <Headline
        lead={counts.data === undefined ? "\u00a0" : `${count(counts.data.all, "payment")}${isNarrowed(search) ? " found" : ""}.`}
        rest={counts.data === undefined ? "\u00a0" : waiting === 0 ? "Nothing needs you." : `${count(waiting, "payment")} ${waiting === 1 ? "needs" : "need"} you.`}
      />
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 bg-background px-5 py-2 md:px-8">
        <Tabs value={group ?? "all"} onValueChange={(value: string) => filter({ group: tabs.find((tab) => tab.group === value)?.group })} className="max-w-full min-w-0 overflow-x-auto [scrollbar-width:none]">
          <TabsList aria-label="Payment state">
            {shownTabs.map((tab) => (
              <TabsTrigger key={tab.label} value={tab.group ?? "all"} className="px-2.5 text-[13px]">
                {tab.label}
                {tab.group === undefined || counts.data === undefined ? null : <span className="tnum text-[11px] text-muted-foreground">{tab.count(counts.data)}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="ml-auto flex w-full min-w-0 flex-wrap gap-2 sm:w-auto sm:flex-nowrap">
          <div className="relative min-w-0 flex-1 basis-full sm:w-52 sm:basis-auto">
            <Icon icon={Search01Icon} className="pointer-events-none absolute top-2.5 left-2.5 text-faint" />
            <Input type="search" aria-label="Find a payment" placeholder="Name, email, order" value={typed} onChange={(event) => setTyped(event.target.value)} className="pl-8" />
          </div>
          <Select items={methodItems} value={method ?? anyMethod} onValueChange={(value) => filter({ method: methodFilterOf(value) })}>
            <SelectTrigger aria-label="Paid with" className={cn("w-40 max-sm:flex-1", method === undefined && "text-muted-foreground")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} align="end">
              {methodItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.value === anyMethod ? null : <PayMark id={item.value} />}
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DaysFilter from={from} to={to} change={filter} />
        </div>
        {account === undefined && currency === undefined ? null : (
          <Button variant="secondary" size="sm" onClick={() => filter({ account: undefined, currency: undefined })}>
            {[account === undefined ? undefined : (account_?.label ?? "One provider account"), currency].filter((part) => part !== undefined).join(", ")}
            <Icon icon={Cancel01Icon} />
            <span className="sr-only">Remove this filter</span>
          </Button>
        )}
      </div>
      {pages.data === undefined ? (
        pages.error === null ? (
          <LoadingRows />
        ) : (
          <Failure failure={pages.error} again={() => void pages.refetch()} className="mx-5 mt-3 md:mx-8" />
        )
      ) : rows.length === 0 ? (
        isNarrowed(search) ? (
          <Empty
            action={
              <Button variant="outline" onClick={() => filter({ q: undefined, method: undefined, currency: undefined, account: undefined, from: undefined, to: undefined })}>
                Show them all
              </Button>
            }
          >
            No payment matches.
          </Empty>
        ) : (
          <Empty
            action={
              <Link to="/products" className="font-medium text-primary underline-offset-4 hover:underline">
                Get a link to share
              </Link>
            }
          >
            {group === undefined ? "No payments yet. They show here as soon as someone pays." : "None right now."}
          </Empty>
        )
      ) : (
        <ul aria-busy={pages.isPlaceholderData} className={cn("transition-opacity", pages.isPlaceholderData && "opacity-60")}>
          {rows.map((payment) => {
            const { label, tone } = statusOf(payment)
            const paid = label === "Paid"
            return (
              <li key={payment.id}>
                <Link
                  to="/payments/$id"
                  params={{ id: payment.id }}
                  search={(current) => current}
                  replace={openId !== undefined}
                  data-id={payment.id}
                  activeOptions={{ includeSearch: false }}
                  className="grid h-[60px] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 border-t px-5 outline-none hover:bg-muted/60 focus-visible:bg-muted data-[status=active]:bg-accent md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_150px_minmax(120px,auto)] md:px-8"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <MethodMark method={payment.paymentMethod} className="size-7 rounded-lg md:hidden" />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{titleOf(payment)}</span>
                      <span className="block truncate text-[13px] text-muted-foreground">{subtitleOf(payment)}</span>
                    </span>
                  </span>
                  <span className="hidden min-w-0 text-[13px] md:block">
                    <MethodName payment={payment} />
                  </span>
                  <span className="hidden md:block">{paid ? <span className="sr-only">Paid</span> : <Status label={label} tone={tone} />}</span>
                  <span className="text-right">
                    <Amount money={payment.amount} struck={tone === "bad"} />
                    <span className="block text-[12px] whitespace-nowrap text-small">
                      <span className="hidden md:inline">{whenOf(payment.createdAt)}</span>
                      <span className="md:hidden">{paid ? dayOf(payment.createdAt) : label}</span>
                    </span>
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      <More hasMore={pages.hasNextPage} loading={pages.isFetchingNextPage} load={loadMore} />
    </Beside>
  )
}
