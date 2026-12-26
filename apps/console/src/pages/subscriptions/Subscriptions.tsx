import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router"
import type { SubscriptionCounts, SubscriptionView } from "@zepay/api-spec"
import { formatMoney, SubscriptionId } from "@zepay/domain"
import type { SubscriptionState } from "@zepay/domain"
import { Amount } from "@zepay/kit/parts/amount"
import { Headline } from "@zepay/kit/parts/headline"
import { Button } from "@zepay/kit/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@zepay/kit/ui/tabs"
import { cn } from "cn"
import { useCallback, useMemo } from "react"
import { known } from "#app/search.ts"
import { usePages, useRead } from "#data/client.ts"
import { count } from "#domain/words.ts"
import { Beside } from "#parts/beside.tsx"
import { Cover } from "#parts/cover.tsx"
import { Empty, Failure } from "#parts/failure.tsx"
import { LoadingRows, More } from "#parts/loading.tsx"
import { SearchField } from "#parts/search-field.tsx"
import { Status } from "#parts/status.tsx"
import { nextOf, stateOf } from "./subscription.ts"
import { SubscriptionDetail } from "./SubscriptionDetail.tsx"

export interface SubscriptionsSearch {
  readonly state?: SubscriptionState | undefined
  readonly q?: string | undefined
}

interface StateTab {
  readonly state: SubscriptionState | undefined
  readonly label: string
  readonly count: (counts: SubscriptionCounts) => number
}

const tabs: ReadonlyArray<StateTab> = [
  { state: undefined, label: "All", count: (counts) => counts.all },
  { state: "active", label: "Active", count: (counts) => counts.active },
  { state: "past_due", label: "Missed a payment", count: (counts) => counts.pastDue },
  { state: "canceling", label: "Ending", count: (counts) => counts.canceling },
  { state: "ended", label: "Ended", count: (counts) => counts.ended }
]

const subscriptionIdOf = known(SubscriptionId)

const Row = ({ subscription, open }: { readonly subscription: SubscriptionView; readonly open: boolean }) => {
  const { label, tone } = stateOf(subscription)
  return (
    <Link
      to="/subscriptions/$id"
      params={{ id: subscription.id }}
      search={(current) => current}
      replace={open}
      activeOptions={{ includeSearch: false }}
      data-id={subscription.id}
      className="grid min-h-[72px] grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-3.5 border-t px-5 py-2.5 outline-none hover:bg-muted/60 focus-visible:bg-muted data-[status=active]:bg-accent md:grid-cols-[40px_minmax(0,1fr)_140px_170px] md:gap-x-5 md:px-8"
    >
      <Cover url={subscription.product.imageUrl} />
      <span className="min-w-0">
        <span className="block truncate font-medium">{subscription.subscriberEmail}</span>
        <span className="block truncate text-[13px] text-muted-foreground">{subscription.product.name}</span>
      </span>
      <span className="hidden md:block">{subscription.state === "active" ? <span className="sr-only">{label}</span> : <Status label={label} tone={tone} />}</span>
      <span className="text-right">
        <Amount money={subscription.amount} />
        <span className="block text-[12px] whitespace-nowrap text-small">{nextOf(subscription)}</span>
      </span>
    </Link>
  )
}

const leadOf = (counts: SubscriptionCounts): string =>
  counts.mrr.amount > 0n ? `${formatMoney(counts.mrr)} every month.` : counts.all === 0 ? "No subscribers yet." : "Nobody is paying right now."

const restOf = (counts: SubscriptionCounts): string => {
  if (counts.all === 0) {
    return "Sell a product with a monthly or yearly price."
  }
  const paying = counts.active + counts.canceling
  return counts.pastDue > 0 ? `${count(counts.pastDue, "subscriber")} missed a payment.` : `From ${count(paying, "subscriber")}.`
}

const restOfFound = (counts: SubscriptionCounts): string => {
  if (counts.all === 0) {
    return "Try part of the email or of the product's name."
  }
  return counts.pastDue === 0 && counts.mrr.amount > 0n ? `${formatMoney(counts.mrr)} every month.` : restOf(counts)
}

export const Subscriptions = () => {
  const { state, q } = useSearch({ from: "/subscriptions" })
  const params = useParams({ strict: false })
  const openId = subscriptionIdOf(params.id)
  const navigate = useNavigate()
  const filter = useCallback(
    (change: SubscriptionsSearch) => {
      void navigate({ to: ".", search: (current) => ({ ...current, ...change }), replace: true })
    },
    [navigate]
  )
  const find = useCallback((words: string | undefined) => filter({ q: words }), [filter])
  const go = useCallback(
    (id: SubscriptionId | undefined) => {
      void navigate(
        id === undefined
          ? { to: "/subscriptions", search: (current) => current }
          : { to: "/subscriptions/$id", params: { id }, search: (current) => current, replace: openId !== undefined }
      )
    },
    [navigate, openId]
  )
  const counts = useRead(["subscriptions", "counts", q], (zepay) => zepay.subscriptions.counts(q === undefined ? {} : { q }))
  const pages = usePages(["subscriptions", "list", state, q], (zepay, cursor) =>
    zepay.subscriptions.list({ limit: 40, ...(state === undefined ? undefined : { state }), ...(q === undefined ? undefined : { q }), ...cursor })
  )
  const rows = useMemo(() => pages.data?.pages.flatMap((page) => page.data) ?? [], [pages.data])
  const ids = useMemo(() => rows.map((row) => row.id), [rows])
  const { fetchNextPage } = pages
  const loadMore = useCallback(() => {
    void fetchNextPage()
  }, [fetchNextPage])
  const total = counts.data
  const shownTabs = tabs.filter((tab) => tab.state === undefined || tab.state === state || (total !== undefined && tab.count(total) > 0))
  return (
    <Beside label="Subscription" openId={openId} ids={ids} go={go} detail={(id, close) => <SubscriptionDetail key={id} id={id} close={close} />}>
      <Headline
        lead={total === undefined ? "\u00a0" : q === undefined ? leadOf(total) : `${count(total.all, "subscription")} found.`}
        rest={total === undefined ? "\u00a0" : q === undefined ? restOf(total) : restOfFound(total)}
      />
      {q === undefined && !counts.isPlaceholderData && total?.all === 0 ? null : (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 bg-background px-5 py-2 md:px-8">
          <Tabs value={state ?? "all"} onValueChange={(value: string) => filter({ state: tabs.find((tab) => tab.state === value)?.state })} className="max-w-full min-w-0 overflow-x-auto [scrollbar-width:none]">
            <TabsList aria-label="Subscription state">
              {shownTabs.map((tab) => (
                <TabsTrigger key={tab.label} value={tab.state ?? "all"} className="px-2.5 text-[13px]">
                  {tab.label}
                  {tab.state === undefined || total === undefined ? null : <span className="tnum text-[11px] text-muted-foreground">{tab.count(total)}</span>}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <SearchField label="Find a subscription" placeholder="Email or product" value={q} change={find} className="ml-auto w-full sm:w-60" />
        </div>
      )}
      {pages.data === undefined ? (
        pages.error === null ? (
          <LoadingRows />
        ) : (
          <Failure failure={pages.error} again={() => void pages.refetch()} className="mx-5 mt-3 md:mx-8" />
        )
      ) : rows.length > 0 ? (
        <ul aria-busy={pages.isPlaceholderData} className={cn("transition-opacity", pages.isPlaceholderData && "opacity-60")}>
          {rows.map((subscription) => (
            <li key={subscription.id}>
              <Row subscription={subscription} open={openId !== undefined} />
            </li>
          ))}
        </ul>
      ) : q !== undefined ? (
        <Empty
          action={
            <Button variant="outline" onClick={() => filter({ q: undefined })}>
              Show them all
            </Button>
          }
        >
          No subscription matches.
        </Empty>
      ) : (
        <Empty
          action={
            <Link to="/products/new" className="font-medium text-primary underline-offset-4 hover:underline">
              New product
            </Link>
          }
        >
          {state === undefined ? "People who subscribe show here." : "None right now."}
        </Empty>
      )}
      <More hasMore={pages.hasNextPage} loading={pages.isFetchingNextPage} load={loadMore} />
    </Beside>
  )
}
