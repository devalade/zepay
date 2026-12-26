import { ArrowRight01Icon, Cancel01Icon } from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"
import type { SubscriptionDetail as Detail, SubscriptionPayment } from "@zepay/api-spec"
import { formatMoney } from "@zepay/domain"
import type { PaymentState, SubscriptionId } from "@zepay/domain"
import { Amount } from "@zepay/kit/parts/amount"
import { Icon } from "@zepay/kit/parts/icon"
import { Button } from "@zepay/kit/ui/button"
import { toast } from "@zepay/kit/ui/sonner"
import { useState } from "react"
import { useRead, useWrite } from "#data/client.ts"
import { dayOf, dayWithin, whenOf } from "#domain/when.ts"
import { shortId } from "#domain/words.ts"
import { Confirm } from "#parts/confirm.tsx"
import { CopyIcon } from "#parts/copy.tsx"
import { Cover } from "#parts/cover.tsx"
import { Fact, Facts } from "#parts/facts.tsx"
import { Failure } from "#parts/failure.tsx"
import { LoadingRows } from "#parts/loading.tsx"
import { Status } from "#parts/status.tsx"
import { canCancel, paysBy, stateOf, storyOf } from "./subscription.ts"

const outcomeOf = (state: PaymentState): string => {
  switch (state) {
    case "succeeded":
      return "Paid"
    case "failed":
      return "Did not go through"
    case "canceled":
      return "Canceled"
    case "recovering":
      return "Trying again"
    case "requires_capture":
    case "partially_captured":
      return "Needs you"
    case "requires_payment_method":
    case "requires_confirmation":
    case "requires_action":
    case "processing":
      return "Waiting for the subscriber"
  }
}

const Paid = ({ payment }: { readonly payment: SubscriptionPayment }) => (
  <li>
    <Link
      to="/payments/$id"
      params={{ id: payment.paymentId }}
      className="group -mx-2 flex min-h-12 items-center justify-between gap-3 rounded-lg px-2 text-[13px] outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span>
        <span className="block font-medium">{outcomeOf(payment.state)}</span>
        <span className="block text-[12px] text-small">{whenOf(payment.createdAt)}</span>
      </span>
      <span className="flex items-center gap-2">
        <Amount money={payment.amount} struck={payment.state === "failed" || payment.state === "canceled"} />
        <Icon icon={ArrowRight01Icon} className="text-faint" />
      </span>
    </Link>
  </li>
)

const Record = ({ detail, close }: { readonly detail: Detail; readonly close: () => void }) => {
  const { subscription, payments } = detail
  const [asking, setAsking] = useState(false)
  const cancel = useWrite((zepay) => zepay.subscriptions.cancel(subscription.id), ["subscriptions"])
  const state = stateOf(subscription)
  const end = dayWithin(subscription.currentPeriodEnd)
  return (
    <article aria-label={`Subscription of ${subscription.subscriberEmail}`} className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-6 pb-8">
        <div className="mb-5 flex h-7 items-center justify-between">
          <Status label={state.label} tone={state.tone} />
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={close}>
            <Icon icon={Cancel01Icon} />
          </Button>
        </div>
        <p>
          <Amount money={subscription.amount} size="xl" /> <span className="text-muted-foreground">every {subscription.interval}</span>
        </p>
        <h2 className="mt-3 text-[15px] font-medium break-words">{subscription.subscriberEmail}</h2>
        <p className="mt-1.5 text-pretty text-muted-foreground">{storyOf(subscription)}</p>
        <Link
          to="/products/$id"
          params={{ id: subscription.productId }}
          className="mt-6 flex items-center gap-3 rounded-xl border p-2.5 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Cover url={subscription.product.imageUrl} />
          <span className="min-w-0 flex-1 truncate font-medium">{subscription.product.name}</span>
          <Icon icon={ArrowRight01Icon} className="mr-1 text-faint" />
        </Link>
        <h3 className="mt-7 mb-1.5 text-[13px] font-medium">Payments</h3>
        {payments.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">None yet.</p>
        ) : (
          <ul>
            {payments.map((payment) => (
              <Paid key={payment.paymentId} payment={payment} />
            ))}
          </ul>
        )}
        <div className="mt-6">
          <Facts>
            <Fact label="Pays by">{paysBy[subscription.methodKind]}</Fact>
            <Fact label="Subscribed">{dayOf(subscription.createdAt)}</Fact>
            <Fact label="Reference">
              <span className="tnum">{shortId(subscription.id)}</span>
              <CopyIcon text={subscription.id} label="Copy reference" />
            </Fact>
          </Facts>
        </div>
      </div>
      {canCancel(subscription) ? (
        <footer className="border-t p-4">
          <Button variant="outline" className="w-full" onClick={() => setAsking(true)}>
            Cancel subscription
          </Button>
        </footer>
      ) : null}
      <Confirm
        open={asking}
        close={() => {
          setAsking(false)
          cancel.reset()
        }}
        title="Cancel this subscription?"
        text={
          subscription.state === "active"
            ? `They keep what they paid for until ${end}. After that, the ${formatMoney(subscription.amount)} is no longer charged. Nothing is refunded.`
            : "Nothing more is charged. What they already paid is not refunded."
        }
        yes="Cancel it"
        no="Keep it"
        danger
        busy={cancel.isPending}
        failure={cancel.error}
        confirm={() =>
          cancel.mutate(undefined, {
            onSuccess: () => {
              setAsking(false)
              toast.success("Canceled. Nothing more is charged.")
            }
          })
        }
      />
    </article>
  )
}

export const SubscriptionDetail = ({ id, close }: { readonly id: SubscriptionId; readonly close: () => void }) => {
  const detail = useRead(["subscriptions", "one", id], (zepay) => zepay.subscriptions.get(id))
  if (detail.data !== undefined) {
    return <Record detail={detail.data} close={close} />
  }
  return (
    <div className="p-6">
      <div className="mb-5 flex justify-end">
        <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={close}>
          <Icon icon={Cancel01Icon} />
        </Button>
      </div>
      {detail.error === null ? <LoadingRows /> : <Failure failure={detail.error} again={() => void detail.refetch()} />}
    </div>
  )
}
