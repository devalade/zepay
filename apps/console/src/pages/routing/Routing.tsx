import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import type { PaymentMethodKind, RoutingOptimization } from "@zepay/api-spec"
import { definitionOf } from "@zepay/connectors"
import { makeMoney, toMinor } from "@zepay/domain"
import type { CurrencyCode } from "@zepay/domain"
import { Headline } from "@zepay/kit/parts/headline"
import { BrandMark, CountryFlag, CurrencyMark, PayMark } from "@zepay/kit/parts/marks"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@zepay/kit/ui/select"
import { toast } from "@zepay/kit/ui/sonner"
import { Option } from "effect"
import { useMemo } from "react"
import type { ReactNode } from "react"
import { useRead, useSession, useWrite } from "#data/client.ts"
import { countryName } from "#domain/country.ts"
import { accountsFor, countriesOf, currenciesOf, inOrder, methodsOf, resolveSelection, routingAccountsOf, routingPairsOf } from "#domain/routing.ts"
import type { RoutingAccount, RoutingSelection, Shares } from "#domain/routing.ts"
import { count, methodName } from "#domain/words.ts"
import { Empty, Failure } from "#parts/failure.tsx"
import { LoadingRows } from "#parts/loading.tsx"
import { ProviderTabs } from "#parts/provider-tabs.tsx"
import { Status } from "#parts/status.tsx"

export interface RoutingSearch {
  readonly paidWith?: PaymentMethodKind | undefined
  readonly currency?: CurrencyCode | undefined
  readonly country?: string | undefined
}

interface PickProps<Value extends string> {
  readonly label: string
  readonly value: Value
  readonly options: ReadonlyArray<Value>
  readonly change: (value: Value) => void
  readonly show: (value: Value) => ReactNode
}

const Pick = <Value extends string>({ label, value, options, change, show }: PickProps<Value>) => (
  <Select
    value={value}
    onValueChange={(next) => {
      if (next !== null) {
        change(next)
      }
    }}
  >
    <SelectTrigger aria-label={label} className="w-full sm:w-44">
      <SelectValue>{show}</SelectValue>
    </SelectTrigger>
    <SelectContent alignItemWithTrigger={false} align="start">
      {options.map((option) => (
        <SelectItem key={option} value={option}>
          {show(option)}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
)

const goals = [
  { value: "approval", title: "Most payments approved", text: "The provider that approves the most goes first." },
  { value: "balanced", title: "Lowest cost", text: "Among those that approve about as many, the cheapest goes first." }
] as const satisfies ReadonlyArray<{ readonly value: RoutingOptimization; readonly title: string; readonly text: string }>

const Goal = ({ value, change }: { readonly value: RoutingOptimization; readonly change: (value: RoutingOptimization) => void }) => (
  <fieldset className="grid gap-3 px-5 pb-8 sm:grid-cols-2 md:px-8">
    <legend className="sr-only">What matters most</legend>
    {goals.map((goal) => (
      <label
        key={goal.value}
        className="flex cursor-pointer gap-3 rounded-xl border p-4 has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
      >
        <input type="radio" name="goal" value={goal.value} checked={goal.value === value} onChange={() => change(goal.value)} className="mt-1 accent-primary" />
        <span>
          <span className="block font-medium">{goal.title}</span>
          <span className="mt-0.5 block text-[13px] text-pretty text-muted-foreground">{goal.text}</span>
        </span>
      </label>
    ))}
  </fieldset>
)

interface TakerProps {
  readonly account: RoutingAccount
  readonly place: number
  readonly share: number | undefined
}

const Taker = ({ account, place, share }: TakerProps) => {
  const percent = share === undefined ? undefined : Math.round(share * 100)
  return (
    <li>
      <Link
        to="/providers/$id"
        params={{ id: account.id }}
        search={{}}
        className="grid min-h-[72px] grid-cols-[16px_36px_minmax(0,1fr)_auto] items-center gap-x-3.5 border-t px-5 py-2.5 outline-none hover:bg-muted/60 focus-visible:bg-muted md:gap-x-5 md:px-8"
      >
        <span className="tnum text-[13px] text-small">{account.enabled ? place : null}</span>
        <BrandMark brand={definitionOf(account.connector)?.logo ?? account.connector} name={account.name} className="size-9 rounded-[10px]" />
        <span className="min-w-0">
          <span className="block truncate font-medium">{account.name}</span>
          <span className="block truncate text-[13px] text-muted-foreground">
            {account.payments === 0 || account.rate === undefined ? "No payments yet" : `Approved ${Math.round(account.rate * 100)}% of ${count(account.payments, "payment")}`}
          </span>
        </span>
        {!account.enabled ? (
          <Status label="Off" tone="quiet" />
        ) : percent === undefined ? null : percent === 0 ? (
          <span className="text-[13px] text-small">Only if the others fail</span>
        ) : (
          <span className="w-24 text-right sm:w-40">
            <span className="tnum block font-medium">{percent}%</span>
            <span aria-hidden="true" className="mt-1.5 ml-auto block h-1 overflow-hidden rounded-full bg-muted">
              <span className="block h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
            </span>
          </span>
        )}
      </Link>
    </li>
  )
}

const noShares: Shares = new Map()

const Takers = ({ selection, accounts }: { readonly selection: RoutingSelection; readonly accounts: ReadonlyArray<RoutingAccount> }) => {
  const run = useRead(["routing", "shares", selection.currency, selection.method, selection.country], (zepay) =>
    zepay.routing.simulate({
      amount: makeMoney(Option.getOrElse(toMinor("5000", selection.currency), () => 5000n), selection.currency),
      currency: selection.currency,
      method: selection.method,
      country: selection.country,
      sampleSize: 200
    })
  )
  if (run.data === undefined && run.error === null) {
    return <LoadingRows />
  }
  const shares: Shares = run.data === undefined ? noShares : new Map(run.data.results.map((entry) => [entry.connectorAccountId, entry.share]))
  return (
    <>
      {run.error === null ? null : <Failure failure={run.error} again={() => void run.refetch()} className="mx-5 mb-4 md:mx-8" />}
      <ol>
        {inOrder(accounts, shares).map((account, index) => (
          <Taker key={account.id} account={account} place={index + 1} share={run.data === undefined ? undefined : (shares.get(account.id) ?? 0)} />
        ))}
      </ol>
    </>
  )
}

export const Routing = () => {
  const { merchant } = useSession()
  const wanted = useSearch({ from: "/providers/routing" })
  const navigate = useNavigate()
  const accounts = useRead(["connectors"], (zepay) => zepay.connectorAccounts.list())
  const overview = useRead(["analytics", "month"], (zepay) => zepay.analytics.overview())
  const config = useRead(["routing", "config"], (zepay) => zepay.routing.get())
  const save = useWrite((zepay, optimize: RoutingOptimization) => zepay.routing.put({ maxAttempts: config.data?.maxAttempts ?? 3, optimize }), ["routing"], () => toast.success("Saved. It counts from the next payment."))
  const failure = accounts.error ?? config.error
  const known = useMemo(
    () => routingAccountsOf(accounts.data?.data ?? [], overview.data?.byConnector ?? []).filter((account) => merchant.mode === "test" || !account.simulator),
    [accounts.data, overview.data, merchant.mode]
  )
  const pairs = useMemo(() => routingPairsOf(known), [known])
  const goal = save.isPending ? save.variables : (config.data?.optimize ?? "approval")
  const top = overview.data?.byMethod.toSorted((left, right) => right.payments - left.payments)[0]
  const recent = top === undefined ? undefined : { currency: top.volume.currency, method: undefined }
  const selection = resolveSelection(known, pairs, { currency: wanted.currency ?? null, method: wanted.paidWith ?? null, country: wanted.country ?? null }, recent, merchant.country)
  const change = (part: RoutingSearch) => void navigate({ to: "/providers/routing", search: { ...wanted, ...part }, replace: true })
  const loaded = accounts.data !== undefined && config.data !== undefined
  return (
    <div data-scroll-restoration-id="routing" className="flex h-full flex-col overflow-y-auto overscroll-contain pb-10">
      <ProviderTabs />
      <Headline lead="We pick the best provider for each payment." rest="If it fails, the next one takes over." />
      {failure !== null && !loaded ? (
        <Failure
          failure={failure}
          again={() => {
            void accounts.refetch()
            void config.refetch()
          }}
          className="mx-5 md:mx-8"
        />
      ) : !loaded ? (
        <LoadingRows />
      ) : (
        <>
          <Goal value={goal} change={(next) => save.mutate(next)} />
          {save.error === null ? null : <Failure failure={save.error} className="mx-5 mb-6 md:mx-8" />}
          {selection === undefined ? (
            <Empty
              action={
                <Link to="/providers/new" search={{}} className="font-medium text-primary underline-offset-4 hover:underline">
                  Add provider
                </Link>
              }
            >
              No provider yet, so there is nothing to choose from.
            </Empty>
          ) : (
            <section aria-labelledby="who">
              <div className="flex flex-wrap items-center gap-2 px-5 pb-4 md:px-8">
                <h2 id="who" className="mr-auto w-full text-[15px] font-medium lg:w-auto">
                  Who gets a payment like this
                </h2>
                <Pick
                  label="Paid with"
                  value={selection.method}
                  options={methodsOf(pairs, null)}
                  change={(method) => change({ paidWith: method })}
                  show={(method) => (
                    <>
                      <PayMark id={method} />
                      {methodName(method)}
                    </>
                  )}
                />
                <Pick
                  label="Currency"
                  value={selection.currency}
                  options={currenciesOf(pairs, selection.method)}
                  change={(currency) => change({ currency, paidWith: selection.method })}
                  show={(currency) => (
                    <>
                      <CurrencyMark currency={currency} />
                      {currency}
                    </>
                  )}
                />
                <Pick
                  label="From"
                  value={selection.country}
                  options={countriesOf(known, selection)}
                  change={(country) => change({ country, paidWith: selection.method, currency: selection.currency })}
                  show={(country) => (
                    <>
                      <CountryFlag country={country} />
                      {countryName(country)}
                    </>
                  )}
                />
              </div>
              <Takers selection={selection} accounts={accountsFor(known, selection)} />
            </section>
          )}
        </>
      )}
    </div>
  )
}
