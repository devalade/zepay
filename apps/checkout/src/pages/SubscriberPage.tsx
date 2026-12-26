import type { SubscriberView } from "@zepay/api-spec"
import type { Subscription } from "@zepay/domain"
import { formatAmount } from "@zepay/domain"
import { Button } from "@zepay/kit/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@zepay/kit/ui/dialog"
import { Spinner } from "@zepay/kit/ui/spinner"
import type { ZepayFailure } from "@zepay/sdk/effect"
import { Result } from "effect"
import { useCallback, useState } from "react"
import type { Gateway } from "#data/gateway.ts"
import { useLoad } from "#data/load.ts"
import { DeadEnd, LoadingPage } from "#parts/loading.tsx"
import { Notice } from "#parts/notice.tsx"
import { dayOf } from "#parts/outcome.tsx"
import { OneSheet, Title } from "#parts/page.tsx"

const nextOf = (subscription: Subscription): string => {
  const day = dayOf(subscription.currentPeriodEnd)
  switch (subscription.state) {
    case "active":
      return `Next payment on ${day}.`
    case "past_due":
      return subscription.graceEndsAt === undefined ? `A payment was due on ${day}.` : `Pay before ${dayOf(subscription.graceEndsAt)} to keep it.`
    case "canceling":
      return `Canceled. It stays on until ${day}.`
    case "ended":
      return "This subscription has ended."
    case "incomplete":
      return "Waiting for the first payment."
  }
}

const Subscribed = ({ gateway, token, view, change }: { readonly gateway: Gateway; readonly token: string; readonly view: SubscriberView; readonly change: (view: SubscriberView) => void }) => {
  const { subscription, productName, sellerName, canPayRenewal } = view
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState<"pay" | "cancel">()
  const [failure, setFailure] = useState<ZepayFailure>()

  const renew = async () => {
    setBusy("pay")
    setFailure(undefined)
    const started = await gateway.renew(token, crypto.randomUUID())
    if (Result.isSuccess(started)) {
      gateway.go(started.success.checkoutUrl)
      return
    }
    setBusy(undefined)
    setFailure(started.failure)
  }

  const cancel = async () => {
    setBusy("cancel")
    setFailure(undefined)
    const canceled = await gateway.cancelSubscription(token)
    setBusy(undefined)
    setAsking(false)
    if (Result.isSuccess(canceled)) {
      change(canceled.success)
    } else {
      setFailure(canceled.failure)
    }
  }

  const { currency, amount } = subscription.amount
  const canCancel = subscription.state === "active" || subscription.state === "past_due"
  return (
    <OneSheet>
      <title>{`${productName} · ${sellerName}`}</title>
      <p className="mb-3 text-pretty text-muted-foreground">
        <span className="font-medium text-foreground">{productName}</span> from {sellerName}
      </p>
      <Title lead={`${currency} ${formatAmount(amount, currency)} every ${subscription.interval}.`} rest={nextOf(subscription)} />
      <div className="mt-6 space-y-3 empty:hidden">
        {failure === undefined ? null : <Notice failure={failure} stage="load" />}
        {canPayRenewal ? (
          <Button className="w-full" disabled={busy !== undefined} onClick={() => void renew()}>
            {busy === "pay" ? <Spinner /> : null}
            Pay {currency} {formatAmount(amount, currency)}
          </Button>
        ) : null}
        {canCancel ? (
          <Button variant="outline" className="w-full" disabled={busy !== undefined} onClick={() => setAsking(true)}>
            Cancel subscription
          </Button>
        ) : null}
      </div>
      <Dialog open={asking} onOpenChange={(open) => setAsking(open || busy === "cancel")}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Cancel this subscription?</DialogTitle>
            <DialogDescription>
              {subscription.state === "active" ? `You keep it until ${dayOf(subscription.currentPeriodEnd)}. Nothing more is charged, and what you paid is not refunded.` : "Nothing more is charged."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy !== undefined} onClick={() => setAsking(false)}>
              Keep it
            </Button>
            <Button variant="destructive" disabled={busy !== undefined} onClick={() => void cancel()}>
              {busy === "cancel" ? <Spinner /> : null}
              Cancel it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </OneSheet>
  )
}

/** A subscriber's own page, from the link in their emails. */
export const SubscriberPage = ({ gateway, token }: { readonly gateway: Gateway; readonly token: string }) => {
  const { data, failure, setData } = useLoad(useCallback(() => gateway.subscription(token), [gateway, token]))
  if (data !== undefined) {
    return <Subscribed gateway={gateway} token={token} view={data} change={setData} />
  }
  return failure === undefined ? <LoadingPage /> : <DeadEnd failure={failure} />
}
