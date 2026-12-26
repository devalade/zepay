import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router"
import type { ReconciliationMismatchCounts } from "@zepay/api-spec"
import { ReconciliationMismatchId } from "@zepay/domain"
import type { ReconciliationMismatch, ReconciliationRun } from "@zepay/domain"
import { Amount } from "@zepay/kit/parts/amount"
import { Headline } from "@zepay/kit/parts/headline"
import { BrandMark } from "@zepay/kit/parts/marks"
import { Spinner } from "@zepay/kit/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@zepay/kit/ui/tabs"
import { cn } from "cn"
import { useCallback, useMemo } from "react"
import { known } from "#app/search.ts"
import { usePages, useRead } from "#data/client.ts"
import { dayNamed, dayNamedWithin } from "#domain/when.ts"
import { count } from "#domain/words.ts"
import { Beside } from "#parts/beside.tsx"
import { Empty, Failure } from "#parts/failure.tsx"
import { LoadingRows, More } from "#parts/loading.tsx"
import { PayoutTabs } from "#parts/payout-tabs.tsx"
import { useProviders } from "#parts/provider.tsx"
import type { ProviderAccount } from "#parts/provider.tsx"
import { Status } from "#parts/status.tsx"
import { CheckDay } from "./CheckDay.tsx"
import { amountOf, kindOf, subjectOf } from "./difference.ts"
import { DifferenceDetail } from "./DifferenceDetail.tsx"

export type ReconciliationView = "settled" | "days"

export interface ReconciliationSearch {
  readonly view?: ReconciliationView | undefined
}

const differenceIdOf = known(ReconciliationMismatchId)

interface RowProps {
  readonly difference: ReconciliationMismatch
  readonly provider: ProviderAccount
  readonly open: boolean
}

const Row = ({ difference, provider, open }: RowProps) => {
  const money = amountOf(difference.zepay) ?? amountOf(difference.provider)
  return (
    <Link
      to="/payouts/reconciliation/$id"
      params={{ id: difference.id }}
      search={(current) => current}
      replace={open}
      activeOptions={{ includeSearch: false }}
      data-id={difference.id}
      className="grid min-h-[68px] grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-3.5 border-t px-5 py-2.5 outline-none hover:bg-muted/60 focus-visible:bg-muted data-[status=active]:bg-accent md:gap-x-5 md:px-8"
    >
      <BrandMark brand={provider.brand} name={provider.name} className="size-7 rounded-lg" />
      <span className="min-w-0">
        <span className="block truncate font-medium">{kindOf(difference)}</span>
        <span className="block truncate text-[13px] text-muted-foreground">
          {subjectOf(difference)}, {provider.name}
        </span>
      </span>
      <span className="text-right">
        {money === undefined ? null : <Amount money={money} />}
        <span className="block text-[12px] whitespace-nowrap text-small">{dayNamed(difference.day)}</span>
      </span>
    </Link>
  )
}

const resultOf = (run: ReconciliationRun): string => {
  switch (run.state) {
    case "pending":
    case "running":
      return "Checking now"
    case "failed":
      return "The provider did not answer. Check this day again."
    case "completed":
      return run.checked === 0 ? "Nothing happened that day" : run.mismatches === 0 ? `${count(run.checked, "record")}, all the same` : `${run.matched} of ${count(run.checked, "record")} the same`
  }
}

const DayRow = ({ run, provider }: { readonly run: ReconciliationRun; readonly provider: ProviderAccount }) => (
  <li className="grid min-h-[68px] grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-3.5 border-t px-5 py-2.5 md:gap-x-5 md:px-8">
    <BrandMark brand={provider.brand} name={provider.name} className="size-7 rounded-lg" />
    <span className="min-w-0">
      <span className="block truncate font-medium">{provider.name}</span>
      <span className="block text-[13px] text-pretty text-muted-foreground">
        {dayNamed(run.day)}. {resultOf(run)}
      </span>
    </span>
    {run.state === "failed" ? (
      <Status label="Not checked" tone="bad" />
    ) : run.state !== "completed" ? (
      <Spinner />
    ) : run.mismatches > 0 ? (
      <Status label={count(run.mismatches, "difference")} tone="you" />
    ) : null}
  </li>
)

const isRunning = (run: ReconciliationRun): boolean => run.state === "pending" || run.state === "running"

const leadOf = (counts: ReconciliationMismatchCounts, runs: ReadonlyArray<ReconciliationRun>): string => {
  if (counts.open > 0) {
    return `${count(counts.open, "difference")} to look at.`
  }
  if (runs.some((run) => run.state === "completed")) {
    return "Your records match."
  }
  return runs.some(isRunning) ? "Checking now." : "Nothing checked yet."
}

const restOf = (runs: ReadonlyArray<ReconciliationRun>): string => {
  const last = runs.reduce<string | undefined>((latest, run) => (run.state === "completed" && (latest === undefined || run.day > latest) ? run.day : latest), undefined)
  return last === undefined ? "We compare with your providers every night." : `Checked up to ${dayNamedWithin(last)}.`
}

export const Reconciliation = () => {
  const { view } = useSearch({ from: "/payouts/reconciliation" })
  const params = useParams({ strict: false })
  const openId = differenceIdOf(params.id)
  const navigate = useNavigate()
  const providerOf = useProviders()
  const go = useCallback(
    (id: ReconciliationMismatchId | undefined) => {
      void navigate(
        id === undefined
          ? { to: "/payouts/reconciliation", search: (current) => current }
          : { to: "/payouts/reconciliation/$id", params: { id }, search: (current) => current, replace: openId !== undefined }
      )
    },
    [navigate, openId]
  )
  const turnTo = useCallback((next: ReconciliationView | undefined) => void navigate({ to: "/payouts/reconciliation", search: { view: next }, replace: true }), [navigate])
  const runs = useRead(["reconciliation", "runs"], (zepay) => zepay.reconciliation.listRuns({ limit: 60 }), { every: (found) => (found.data.some(isRunning) ? 3000 : undefined) })
  const checking = runs.data?.data.some(isRunning) === true
  const counts = useRead(["reconciliation", "counts", String(checking)], (zepay) => zepay.reconciliation.countMismatches())
  const state = view === "settled" ? "resolved" : "open"
  const pages = usePages(["reconciliation", "list", state, String(checking)], (zepay, cursor) => zepay.reconciliation.listMismatches({ limit: 40, state, ...cursor }))
  const rows = useMemo(() => pages.data?.pages.flatMap((page) => page.data) ?? [], [pages.data])
  const ids = useMemo(() => (view === "days" ? [] : rows.map((row) => row.id)), [rows, view])
  const { fetchNextPage } = pages
  const loadMore = useCallback(() => {
    void fetchNextPage()
  }, [fetchNextPage])
  const ready = runs.data !== undefined && counts.data !== undefined
  const days = runs.data?.data ?? []
  return (
    <Beside
      label="Difference"
      openId={openId}
      ids={ids}
      go={go}
      detail={(id, close) => {
        const difference = rows.find((row) => row.id === id)
        return difference === undefined ? (
          <div className="p-6">{pages.data === undefined ? <LoadingRows /> : <Empty>This difference is not in this list anymore.</Empty>}</div>
        ) : (
          <DifferenceDetail key={id} difference={difference} close={close} />
        )
      }}
    >
      <PayoutTabs />
      <Headline lead={ready ? leadOf(counts.data, days) : "\u00a0"} rest={ready ? restOf(days) : "\u00a0"}>
        <CheckDay started={() => turnTo("days")} />
      </Headline>
      {ready && days.length > 0 ? (
        <div className="sticky top-0 z-10 bg-background px-5 py-2 md:px-8">
          <Tabs value={view ?? "open"} onValueChange={(value: string) => turnTo(value === "settled" || value === "days" ? value : undefined)} className="max-w-full overflow-x-auto [scrollbar-width:none]">
            <TabsList aria-label="Differences">
              <TabsTrigger value="open" className="px-2.5 text-[13px]">
                To look at <span className="tnum text-[11px] text-muted-foreground">{counts.data.open}</span>
              </TabsTrigger>
              <TabsTrigger value="settled" className="px-2.5 text-[13px]">
                Settled <span className="tnum text-[11px] text-muted-foreground">{counts.data.resolved}</span>
              </TabsTrigger>
              <TabsTrigger value="days" className="px-2.5 text-[13px]">
                Days checked
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      ) : null}
      {runs.error !== null && runs.data === undefined ? (
        <Failure failure={runs.error} again={() => void runs.refetch()} className="mx-5 md:mx-8" />
      ) : !ready ? (
        <LoadingRows />
      ) : days.length === 0 ? null : view === "days" ? (
        <ul>
          {days.map((run) => (
            <DayRow key={run.id} run={run} provider={providerOf(run.connectorAccountId)} />
          ))}
        </ul>
      ) : pages.data === undefined ? (
        pages.error === null ? (
          <LoadingRows />
        ) : (
          <Failure failure={pages.error} again={() => void pages.refetch()} className="mx-5 md:mx-8" />
        )
      ) : rows.length === 0 ? (
        <Empty>{view === "settled" ? "Nothing settled yet." : "Nothing to look at."}</Empty>
      ) : (
        <>
          <ul aria-busy={pages.isPlaceholderData} className={cn("transition-opacity", pages.isPlaceholderData && "opacity-60")}>
            {rows.map((difference) => (
              <li key={difference.id}>
                <Row difference={difference} provider={providerOf(difference.connectorAccountId)} open={openId !== undefined} />
              </li>
            ))}
          </ul>
          <More hasMore={pages.hasNextPage} loading={pages.isFetchingNextPage} load={loadMore} />
        </>
      )}
    </Beside>
  )
}
