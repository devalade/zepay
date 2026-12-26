import { Add01Icon, WebhookIcon } from "@hugeicons/core-free-icons"
import { Link, useMatchRoute, useNavigate, useParams } from "@tanstack/react-router"
import type { WebhookEndpoint } from "@zepay/api-spec"
import { WebhookId } from "@zepay/domain"
import { Headline } from "@zepay/kit/parts/headline"
import { Icon } from "@zepay/kit/parts/icon"
import { buttonVariants } from "@zepay/kit/ui/button"
import { useCallback, useMemo } from "react"
import { known } from "#app/search.ts"
import { useRead } from "#data/client.ts"
import { count } from "#domain/words.ts"
import { Beside } from "#parts/beside.tsx"
import { DeveloperTabs } from "#parts/developer-tabs.tsx"
import { Empty, Failure } from "#parts/failure.tsx"
import { FormSheet } from "#parts/form-sheet.tsx"
import { LoadingRows } from "#parts/loading.tsx"
import { Status } from "#parts/status.tsx"
import { EndpointDetail } from "./EndpointDetail.tsx"
import { EndpointForm } from "./EndpointForm.tsx"
import { isOn, listensTo, shortAddress } from "./webhook.ts"

const endpointIdOf = known(WebhookId)

const Today = ({ endpoint }: { readonly endpoint: WebhookEndpoint }) => {
  const { succeeded, failed } = endpoint.stats24h ?? { succeeded: 0, failed: 0 }
  return succeeded + failed === 0 ? (
    <span className="text-[13px] text-small">Quiet today</span>
  ) : (
    <span className="text-right">
      <span className="tnum block font-medium">{succeeded} received</span>
      <span className={failed === 0 ? "block text-[12px] text-small" : "block text-[12px] text-destructive"}>{failed === 0 ? "none missed" : `${failed} missed`}</span>
    </span>
  )
}

const Row = ({ endpoint, open }: { readonly endpoint: WebhookEndpoint; readonly open: boolean }) => (
  <Link
    to="/developers/webhooks/$id"
    params={{ id: endpoint.id }}
    replace={open}
    data-id={endpoint.id}
    className="grid min-h-[72px] grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-x-3.5 border-t px-5 py-2.5 outline-none hover:bg-muted/60 focus-visible:bg-muted data-[status=active]:bg-accent md:gap-x-5 md:px-8"
  >
    <span className="flex size-9 items-center justify-center rounded-[10px] border text-muted-foreground">
      <Icon icon={WebhookIcon} />
    </span>
    <span className="min-w-0">
      <span className="block truncate font-medium">{shortAddress(endpoint.url)}</span>
      <span className="block truncate text-[13px] text-muted-foreground">{endpoint.description === undefined ? listensTo(endpoint) : `${endpoint.description}, ${listensTo(endpoint).toLowerCase()}`}</span>
    </span>
    {isOn(endpoint) ? <Today endpoint={endpoint} /> : <Status label="Off" tone="quiet" />}
  </Link>
)

export const Webhooks = () => {
  const params = useParams({ strict: false })
  const adding = useMatchRoute()({ to: "/developers/webhooks/new" }) !== false
  const openId = adding ? undefined : endpointIdOf(params.id)
  const navigate = useNavigate()
  const endpoints = useRead(["webhooks", "endpoints"], (zepay) => zepay.webhooks.listEndpoints({ limit: 100 }))
  const rows = useMemo(() => (endpoints.data?.data ?? []).toSorted((left, right) => Number(isOn(right)) - Number(isOn(left))), [endpoints.data])
  const ids = useMemo(() => rows.map((endpoint) => endpoint.id), [rows])
  const go = useCallback(
    (id: WebhookId | undefined) => {
      void navigate(id === undefined ? { to: "/developers/webhooks" } : { to: "/developers/webhooks/$id", params: { id }, replace: openId !== undefined })
    },
    [navigate, openId]
  )
  const loaded = endpoints.data !== undefined
  const missed = rows.reduce((sum, endpoint) => sum + (endpoint.stats24h?.failed ?? 0), 0)
  return (
    <>
      <Beside
        label="Endpoint"
        openId={openId}
        ids={ids}
        go={go}
        detail={(id, close) => {
          const endpoint = rows.find((entry) => entry.id === id)
          return endpoint === undefined ? <div className="p-6">{loaded ? <Empty>This endpoint is not here anymore.</Empty> : <LoadingRows />}</div> : <EndpointDetail key={id} endpoint={endpoint} close={close} />
        }}
      >
        <DeveloperTabs />
        <Headline
          lead={loaded ? (rows.length === 0 ? "Your app hears nothing yet." : missed === 0 ? "Your app hears everything." : `Your app missed ${count(missed, "message")}.`) : "\u00a0"}
          rest={loaded ? (rows.length === 0 ? "Give us an address to call when someone pays." : missed === 0 ? "No message was missed today." : "We keep trying for a while.") : "\u00a0"}
        >
          <Link to="/developers/webhooks/new" className={buttonVariants()}>
            <Icon icon={Add01Icon} />
            Add endpoint
          </Link>
        </Headline>
        {loaded ? (
          <ul>
            {rows.map((endpoint) => (
              <li key={endpoint.id}>
                <Row endpoint={endpoint} open={openId !== undefined} />
              </li>
            ))}
          </ul>
        ) : endpoints.error === null ? (
          <LoadingRows />
        ) : (
          <Failure failure={endpoints.error} again={() => void endpoints.refetch()} className="mx-5 md:mx-8" />
        )}
      </Beside>
      <FormSheet open={adding} close={() => go(undefined)}>
        <EndpointForm saved={go} />
      </FormSheet>
    </>
  )
}
