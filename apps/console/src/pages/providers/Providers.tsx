import { Add01Icon } from "@hugeicons/core-free-icons"
import { Link, useMatchRoute, useNavigate, useParams, useSearch } from "@tanstack/react-router"
import type { ConnectorAccount, ConnectorAnalytics } from "@zepay/api-spec"
import { definitionOf } from "@zepay/connectors"
import { ConnectorAccountId } from "@zepay/domain"
import { Headline } from "@zepay/kit/parts/headline"
import { Icon } from "@zepay/kit/parts/icon"
import { BrandMark } from "@zepay/kit/parts/marks"
import { buttonVariants } from "@zepay/kit/ui/button"
import { useCallback, useMemo } from "react"
import { known } from "#app/search.ts"
import { useRead, useSession } from "#data/client.ts"
import { currencyOf } from "#domain/wallets.ts"
import { count } from "#domain/words.ts"
import { Beside } from "#parts/beside.tsx"
import { Empty, Failure } from "#parts/failure.tsx"
import { FormSheet } from "#parts/form-sheet.tsx"
import { LoadingRows } from "#parts/loading.tsx"
import { accountNameOf } from "#parts/provider.tsx"
import { ProviderTabs } from "#parts/provider-tabs.tsx"
import { Status } from "#parts/status.tsx"
import { ChooseProvider, ConnectProvider } from "./ConnectProvider.tsx"
import { isOn, takesOf } from "./provider.ts"
import { ProviderDetail } from "./ProviderDetail.tsx"

export interface ProvidersSearch {
  /** The provider being connected. */
  readonly kind?: string | undefined
}

const accountIdOf = known(ConnectorAccountId)

interface RowProps {
  readonly account: ConnectorAccount
  readonly results: ConnectorAnalytics | undefined
  readonly open: boolean
}

const Row = ({ account, results, open }: RowProps) => {
  const definition = definitionOf(account.connector)
  const name = accountNameOf(account)
  return (
    <Link
      to="/providers/$id"
      params={{ id: account.id }}
      replace={open}
      data-id={account.id}
      className="grid min-h-[72px] grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-x-3.5 border-t px-5 py-2.5 outline-none hover:bg-muted/60 focus-visible:bg-muted data-[status=active]:bg-accent md:gap-x-5 md:px-8"
    >
      <BrandMark brand={definition?.logo ?? account.connector} name={name} className="size-9 rounded-[10px]" />
      <span className="min-w-0">
        <span className="block truncate font-medium">{name}</span>
        <span className="block truncate text-[13px] text-muted-foreground">{definition === undefined ? null : takesOf(definition)}</span>
      </span>
      {isOn(account) ? (
        <span className="text-right">
          {results === undefined || results.payments === 0 ? (
            <span className="text-[13px] text-small">No payments yet</span>
          ) : (
            <>
              <span className="tnum block font-medium">{Math.round(results.authorizationRate * 100)}% approved</span>
              <span className="block text-[12px] text-small">{count(results.payments, "payment")}</span>
            </>
          )}
        </span>
      ) : (
        <Status label="Off" tone="quiet" />
      )}
    </Link>
  )
}

export const Providers = () => {
  const { merchant } = useSession()
  const { kind } = useSearch({ from: "/providers" })
  const params = useParams({ strict: false })
  const adding = useMatchRoute()({ to: "/providers/new" }) !== false
  const openId = adding ? undefined : accountIdOf(params.id)
  const navigate = useNavigate()
  const accounts = useRead(["connectors"], (zepay) => zepay.connectorAccounts.list())
  const overview = useRead(["analytics", "month"], (zepay) => zepay.analytics.overview())
  const resultsOf = (id: ConnectorAccountId) => overview.data?.byConnector.find((entry) => entry.connectorAccountId === id)
  const rows = useMemo(() => (accounts.data?.data ?? []).toSorted((left, right) => Number(isOn(right)) - Number(isOn(left))), [accounts.data])
  const ids = useMemo(() => rows.map((account) => account.id), [rows])
  const go = useCallback(
    (id: ConnectorAccountId | undefined) => {
      void navigate(id === undefined ? { to: "/providers", search: {} } : { to: "/providers/$id", params: { id }, search: {}, replace: openId !== undefined })
    },
    [navigate, openId]
  )
  const on = rows.filter(isOn).length
  const loaded = accounts.data !== undefined
  const choice = kind === undefined ? undefined : definitionOf(kind)
  const approved = overview.data
  return (
    <>
      <Beside
        label="Provider"
        openId={openId}
        ids={ids}
        go={go}
        detail={(id, close) => {
          const account = rows.find((entry) => entry.id === id)
          return account === undefined ? (
            <div className="p-6">{loaded ? <Empty>This provider is not here anymore.</Empty> : <LoadingRows />}</div>
          ) : (
            <ProviderDetail
              key={id}
              account={account}
              results={resultsOf(id)}
              othersOn={on - Number(isOn(account))}
              currency={currencyOf(merchant.country) ?? "NGN"}
              close={close}
            />
          )
        }}
      >
        <ProviderTabs />
        <Headline
          lead={loaded ? (on === 0 ? "Nobody can pay you yet." : `${count(on, "provider")} on.`) : "\u00a0"}
          rest={
            loaded
              ? rows.length === 0
                ? "Connect the provider that holds your money."
                : on === 0
                  ? "Turn a provider on."
                  : approved === undefined
                    ? "\u00a0"
                    : approved.payments === 0
                      ? "No payments in the last 30 days."
                      : `${Math.round(approved.authorizationRate * 100)}% of payments approved.`
              : "\u00a0"
          }
        >
          <Link to="/providers/new" search={{}} className={buttonVariants()}>
            <Icon icon={Add01Icon} />
            Add provider
          </Link>
        </Headline>
        {loaded ? (
          <ul>
            {rows.map((account) => (
              <li key={account.id}>
                <Row account={account} results={resultsOf(account.id)} open={openId !== undefined} />
              </li>
            ))}
          </ul>
        ) : accounts.error === null ? (
          <LoadingRows />
        ) : (
          <Failure failure={accounts.error} again={() => void accounts.refetch()} className="mx-5 md:mx-8" />
        )}
      </Beside>
      <FormSheet open={adding} close={() => go(undefined)}>
        {choice === undefined ? (
          <ChooseProvider />
        ) : loaded ? (
          <ConnectProvider key={choice.kind} definition={choice} another={rows.some((account) => account.connector === choice.kind)} connected={go} />
        ) : (
          <LoadingRows />
        )}
      </FormSheet>
    </>
  )
}
