import { SentIcon } from "@hugeicons/core-free-icons"
import { Link, useMatchRoute, useNavigate, useParams, useSearch } from "@tanstack/react-router"
import type { PayoutCounts, PayoutListQuery } from "@zepay/api-spec"
import { PayoutId } from "@zepay/domain"
import type { Payout } from "@zepay/domain"
import { Amount } from "@zepay/kit/parts/amount"
import { Headline } from "@zepay/kit/parts/headline"
import { Icon } from "@zepay/kit/parts/icon"
import { BrandMark } from "@zepay/kit/parts/marks"
import { Button, buttonVariants } from "@zepay/kit/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@zepay/kit/ui/tabs"
import { cn } from "cn"
import { useCallback, useMemo } from "react"
import { known } from "#app/search.ts"
import { usePages, useRead } from "#data/client.ts"
import { dayOf, dayWithin } from "#domain/when.ts"
import { count, methodName } from "#domain/words.ts"
import { Beside } from "#parts/beside.tsx"
import { Empty, Failure } from "#parts/failure.tsx"
import { FormSheet, SheetTop } from "#parts/form-sheet.tsx"
import { LoadingRows, More } from "#parts/loading.tsx"
import { PayoutTabs } from "#parts/payout-tabs.tsx"
import { SearchField } from "#parts/search-field.tsx"
import { Status } from "#parts/status.tsx"
import { recipientOf, stateOf } from "./payout.ts"
import { PayoutDetail } from "./PayoutDetail.tsx"
import { SendAgain, SendMoney } from "./SendMoney.tsx"
import { senderNames, useWallets } from "./use-wallets.ts"

export type PayoutShow = "moving" | "arrived" | "failed"

export interface PayoutsSearch {
  readonly show?: PayoutShow | undefined
  readonly q?: string | undefined
  /** A failed payout to send again. */
  readonly again?: PayoutId | undefined
}

interface ShowTab {
  readonly show: PayoutShow | undefined
  readonly label: string
  readonly count: (counts: PayoutCounts) => number
}

const tabs: ReadonlyArray<ShowTab> = [
  { show: undefined, label: "All", count: (counts) => counts.all },
  { show: "moving", label: "On its way", count: (counts) => counts.pending + counts.processing },
  { show: "arrived", label: "Arrived", count: (counts) => counts.succeeded },
  { show: "failed", label: "Failed", count: (counts) => counts.failed }
]

const queries = {
  moving: { status: "open" },
  arrived: { state: "succeeded" },
  failed: { state: "failed" }
} as const satisfies Record<PayoutShow, PayoutListQuery>

const payoutIdOf = known(PayoutId)

const Row = ({ payout, open }: { readonly payout: Payout; readonly open: boolean }) => {
  const { label, tone } = stateOf(payout)
  const { recipient } = payout
  return (
    <Link
      to="/payouts/$id"
      params={{ id: payout.id }}
      search={(current) => current}
      replace={open}
      activeOptions={{ includeSearch: false }}
      data-id={payout.id}
      className="grid min-h-[68px] grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-3.5 border-t px-5 py-2.5 outline-none hover:bg-muted/60 focus-visible:bg-muted data-[status=active]:bg-accent md:grid-cols-[28px_minmax(0,1fr)_120px_150px] md:gap-x-5 md:px-8"
    >
      <BrandMark brand={recipient.network} name={methodName(recipient.network)} className="size-7 rounded-lg" />
      <span className="min-w-0">
        <span className="block truncate font-medium">{recipientOf(payout)}</span>
        <span className="tnum block truncate text-[13px] text-muted-foreground">
          {payout.reason ?? (recipient.name === undefined ? methodName(recipient.network) : recipient.phoneNumber)}
        </span>
      </span>
      <span className="hidden md:block">{payout.state === "succeeded" ? <span className="sr-only">{label}</span> : <Status label={label} tone={tone} />}</span>
      <span className="text-right">
        <Amount money={payout.amount} struck={payout.state === "failed"} />
        <span className="block text-[12px] whitespace-nowrap text-small">
          {payout.state === "succeeded" ? (
            dayOf(payout.createdAt)
          ) : (
            <>
              <span className="md:hidden">
                {label}, {dayWithin(payout.createdAt)}
              </span>
              <span className="max-md:hidden">{dayOf(payout.createdAt)}</span>
            </>
          )}
        </span>
      </span>
    </Link>
  )
}

const restOf = (counts: PayoutCounts): string => {
  const moving = counts.pending + counts.processing
  const parts = [moving > 0 ? `${moving} on the way` : undefined, counts.failed > 0 ? `${counts.failed} failed` : undefined].filter((part) => part !== undefined)
  return parts.length === 0 ? "None waiting, none failed." : `${parts.join(", ")}.`
}

const NoSender = () => (
  <>
    <p className="text-pretty text-muted-foreground">
      None of your providers can send money out. {senderNames.join(" and ")} can.
    </p>
    <Link to="/providers" className={cn(buttonVariants(), "mt-4")}>
      Choose a provider
    </Link>
  </>
)

export const Payouts = () => {
  const { show, q, again } = useSearch({ from: "/payouts" })
  const params = useParams({ strict: false })
  const making = useMatchRoute()({ to: "/payouts/new" }) !== false
  const openId = making ? undefined : payoutIdOf(params.id)
  const navigate = useNavigate()
  const filter = useCallback(
    (change: PayoutsSearch) => {
      void navigate({ to: ".", search: (current) => ({ ...current, ...change }), replace: true })
    },
    [navigate]
  )
  const find = useCallback((words: string | undefined) => filter({ q: words }), [filter])
  const go = useCallback(
    (id: PayoutId | undefined) => {
      void navigate(
        id === undefined
          ? { to: "/payouts", search: (current) => ({ ...current, again: undefined }) }
          : { to: "/payouts/$id", params: { id }, search: (current) => ({ ...current, again: undefined }), replace: openId !== undefined }
      )
    },
    [navigate, openId]
  )
  const wallets = useWallets()
  const counts = useRead(["payouts", "counts", q], (zepay) => zepay.payouts.counts(q === undefined ? {} : { q }), { every: (found) => (found.pending + found.processing > 0 ? 10_000 : undefined) })
  const pages = usePages(["payouts", "list", show, q], (zepay, cursor) =>
    zepay.payouts.list({ limit: 40, ...(show === undefined ? undefined : queries[show]), ...(q === undefined ? undefined : { q }), ...cursor })
  )
  const rows = useMemo(() => pages.data?.pages.flatMap((page) => page.data) ?? [], [pages.data])
  const ids = useMemo(() => rows.map((row) => row.id), [rows])
  const { fetchNextPage } = pages
  const loadMore = useCallback(() => {
    void fetchNextPage()
  }, [fetchNextPage])
  const total = counts.data
  const none = q === undefined && !counts.isPlaceholderData && total?.all === 0
  const canSend = wallets !== undefined && wallets.length > 0
  const shownTabs = tabs.filter((tab) => tab.show === undefined || tab.show === show || (total !== undefined && tab.count(total) > 0))
  return (
    <>
      <Beside label="Payout" openId={openId} ids={ids} go={go} detail={(id, close) => <PayoutDetail key={id} id={id} close={close} />}>
        <PayoutTabs />
        <Headline
          lead={total === undefined ? "\u00a0" : none ? "No money sent yet." : q === undefined ? `${count(total.succeeded, "payout")} arrived.` : `${count(total.all, "payout")} found.`}
          rest={total === undefined ? "\u00a0" : none ? "Pay a supplier or your team from here." : restOf(total)}
        >
          {canSend ? (
            <Link to="/payouts/new" search={(current) => current} className={buttonVariants()}>
              <Icon icon={SentIcon} />
              Send money
            </Link>
          ) : null}
        </Headline>
        {wallets?.length === 0 ? (
          <div className="mx-5 mb-5 max-w-md md:mx-8">
            <NoSender />
          </div>
        ) : null}
        {total === undefined || none ? null : (
          <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 bg-background px-5 py-2 md:px-8">
            <Tabs value={show ?? "all"} onValueChange={(value: string) => filter({ show: tabs.find((tab) => tab.show === value)?.show })} className="max-w-full min-w-0 overflow-x-auto [scrollbar-width:none]">
              <TabsList aria-label="Payout state">
                {shownTabs.map((tab) => (
                  <TabsTrigger key={tab.label} value={tab.show ?? "all"} className="px-2.5 text-[13px]">
                    {tab.label}
                    {tab.show === undefined ? null : <span className="tnum text-[11px] text-muted-foreground">{tab.count(total)}</span>}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <SearchField label="Find a payout" placeholder="Name or phone" value={q} change={find} className="ml-auto w-full sm:w-60" />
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
            {rows.map((payout) => (
              <li key={payout.id}>
                <Row payout={payout} open={openId !== undefined} />
              </li>
            ))}
          </ul>
        ) : none ? null : (
          <Empty
            action={
              <Button variant="outline" onClick={() => filter({ q: undefined, show: undefined })}>
                Show them all
              </Button>
            }
          >
            No payout matches.
          </Empty>
        )}
        <More hasMore={pages.hasNextPage} loading={pages.isFetchingNextPage} load={loadMore} />
      </Beside>
      <FormSheet open={making} close={() => go(undefined)}>
        {wallets === undefined ? (
          <LoadingRows />
        ) : canSend ? (
          again === undefined ? (
            <SendMoney wallets={wallets} again={undefined} sent={go} />
          ) : (
            <SendAgain id={again} wallets={wallets} sent={go} />
          )
        ) : (
          <>
            <SheetTop title="Send money" />
            <div className="px-6 py-4">
              <NoSender />
            </div>
          </>
        )}
      </FormSheet>
    </>
  )
}
