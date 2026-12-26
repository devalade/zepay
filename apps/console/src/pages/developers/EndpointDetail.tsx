import { ArrowReloadHorizontalIcon, Cancel01Icon, PencilEdit02Icon, SentIcon, ViewIcon, ViewOffSlashIcon } from "@hugeicons/core-free-icons"
import type { WebhookDelivery, WebhookEndpoint } from "@zepay/api-spec"
import { Icon } from "@zepay/kit/parts/icon"
import { Button } from "@zepay/kit/ui/button"
import { Label } from "@zepay/kit/ui/label"
import { toast } from "@zepay/kit/ui/sonner"
import { Spinner } from "@zepay/kit/ui/spinner"
import { Switch } from "@zepay/kit/ui/switch"
import { useState } from "react"
import { useRead, useWrite } from "#data/client.ts"
import { whenOf } from "#domain/when.ts"
import { Confirm } from "#parts/confirm.tsx"
import { CopyIcon } from "#parts/copy.tsx"
import { Fact, Facts } from "#parts/facts.tsx"
import { Empty, Failure } from "#parts/failure.tsx"
import { FormSheet } from "#parts/form-sheet.tsx"
import { IconAction } from "#parts/icon-action.tsx"
import { LoadingRows } from "#parts/loading.tsx"
import { Status } from "#parts/status.tsx"
import { EndpointForm } from "./EndpointForm.tsx"
import { deliveryStatus, eventWords, isMoving, isOn, listensTo, shortAddress } from "./webhook.ts"

const Delivery = ({ delivery }: { readonly delivery: WebhookDelivery }) => {
  const again = useWrite((zepay) => zepay.webhooks.replayDelivery(delivery.id), ["webhooks"], () => toast.success("Sent again"))
  const status = deliveryStatus(delivery)
  const failed = delivery.status === "failed" || delivery.status === "failing"
  return (
    <li className="border-t py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">{eventWords(delivery.eventType)}</p>
          <p className="mt-0.5 text-[12px] text-small">{whenOf(delivery.createdAt)}</p>
        </div>
        <div className="flex items-center gap-1">
          <Status label={status.label} tone={status.tone} />
          {failed ? <IconAction label="Send again now" icon={ArrowReloadHorizontalIcon} busy={again.isPending} press={() => again.mutate()} /> : null}
        </div>
      </div>
      {failed && delivery.lastError !== undefined ? (
        <p className="mt-2 rounded-lg bg-muted px-3 py-2 text-[13px] break-words">
          {delivery.lastStatusCode === undefined ? "Your server did not answer." : `Your server answered ${delivery.lastStatusCode}.`}
          {delivery.lastResponseExcerpt === undefined ? null : <code className="mt-1 block font-mono text-[12px] text-muted-foreground">{delivery.lastResponseExcerpt}</code>}
        </p>
      ) : null}
      {again.error === null ? null : <Failure failure={again.error} className="mt-2" />}
    </li>
  )
}

const Secret = ({ endpoint }: { readonly endpoint: WebhookEndpoint }) => {
  const [shown, setShown] = useState(false)
  const [asking, setAsking] = useState(false)
  const read = useRead(["webhooks", "secret", endpoint.id], (zepay) => zepay.webhooks.getEndpoint(endpoint.id), { enabled: shown })
  const roll = useWrite((zepay) => zepay.webhooks.rollSecret(endpoint.id), ["webhooks"], () => {
    setAsking(false)
    setShown(true)
    toast.success("New secret made")
  })
  const secret = shown ? read.data?.secret : undefined
  return (
    <>
      <Fact label="Signing secret">
        <span className="min-w-0 truncate font-mono text-[12.5px]">{secret ?? "whsec_••••••••"}</span>
        {secret === undefined ? null : <CopyIcon text={secret} label="Copy the signing secret" />}
        <IconAction label={shown ? "Hide the secret" : "Show the secret"} icon={shown ? ViewOffSlashIcon : ViewIcon} busy={shown && read.isPending} press={() => setShown(!shown)} />
        <IconAction label="Make a new secret" icon={ArrowReloadHorizontalIcon} press={() => setAsking(true)} />
      </Fact>
      <Confirm
        open={asking}
        close={() => {
          setAsking(false)
          roll.reset()
        }}
        title="Make a new secret?"
        text="The old one stops working at once. Your server must use the new one to trust our messages."
        yes="Make a new one"
        no="Keep it"
        danger
        busy={roll.isPending}
        failure={roll.error}
        confirm={() => roll.mutate()}
      />
    </>
  )
}

export const EndpointDetail = ({ endpoint, close }: { readonly endpoint: WebhookEndpoint; readonly close: () => void }) => {
  const [editing, setEditing] = useState(false)
  const on = isOn(endpoint)
  const deliveries = useRead(["webhooks", "deliveries", endpoint.id], (zepay) => zepay.webhooks.listDeliveries(endpoint.id, { limit: 20 }), {
    every: (page) => (page.data.some(isMoving) ? 3000 : undefined)
  })
  const turn = useWrite((zepay, enabled: boolean) => zepay.webhooks.updateEndpoint(endpoint.id, { enabled }), ["webhooks"], (changed) =>
    toast.success(isOn(changed) ? "We call it again" : "We stopped calling it")
  )
  const test = useWrite((zepay) => zepay.webhooks.testEndpoint(endpoint.id), ["webhooks"], () => toast.success("Test message sent"))
  return (
    <article aria-label={shortAddress(endpoint.url)} className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-6 pb-8">
        <div className="mb-5 flex h-7 items-center justify-between">
          <IconAction label="Edit the endpoint" icon={PencilEdit02Icon} press={() => setEditing(true)} />
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={close}>
            <Icon icon={Cancel01Icon} />
          </Button>
        </div>
        <h2 className="font-display text-[20px] leading-tight font-medium tracking-[-0.02em] break-all">{shortAddress(endpoint.url)}</h2>
        {endpoint.description === undefined ? null : <p className="mt-1.5 text-pretty text-muted-foreground">{endpoint.description}</p>}
        <div className="mt-6 flex items-center justify-between gap-4 rounded-xl border px-4 py-3">
          <Label htmlFor="gets-calls">Gets messages</Label>
          <Switch id="gets-calls" checked={on} disabled={turn.isPending} onCheckedChange={(next) => turn.mutate(next)} />
        </div>
        {turn.error === null ? null : <Failure failure={turn.error} className="mt-3" />}
        <div className="mt-6">
          <Facts>
            <Fact label="Hears about">{listensTo(endpoint)}</Fact>
            <Secret endpoint={endpoint} />
          </Facts>
        </div>
        <section className="mt-7">
          <div className="mb-3 flex min-h-7 items-center justify-between">
            <h3 className="font-medium">Messages</h3>
            <Button variant="outline" size="sm" disabled={test.isPending || !on} onClick={() => test.mutate()}>
              {test.isPending ? <Spinner /> : <Icon icon={SentIcon} />}
              Send a test
            </Button>
          </div>
          {test.error === null ? null : <Failure failure={test.error} className="mb-3" />}
          {deliveries.data === undefined ? (
            deliveries.error === null ? (
              <LoadingRows />
            ) : (
              <Failure failure={deliveries.error} again={() => void deliveries.refetch()} />
            )
          ) : deliveries.data.data.length === 0 ? (
            <Empty>Nothing sent yet.</Empty>
          ) : (
            <ul className="border-b">
              {deliveries.data.data.map((delivery) => (
                <Delivery key={delivery.id} delivery={delivery} />
              ))}
            </ul>
          )}
        </section>
      </div>
      <FormSheet open={editing} close={() => setEditing(false)}>
        <EndpointForm endpoint={endpoint} saved={() => setEditing(false)} />
      </FormSheet>
    </article>
  )
}
