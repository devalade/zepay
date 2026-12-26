import { Cancel01Icon, CheckmarkCircle02Icon, Undo03Icon } from "@hugeicons/core-free-icons"
import type { PaymentView } from "@zepay/api-spec"
import { Link } from "@tanstack/react-router"
import { formatMoney, makeMoney, SubscriptionId } from "@zepay/domain"
import type { PaymentAttempt, PaymentId } from "@zepay/domain"
import { Amount } from "@zepay/kit/parts/amount"
import { Icon } from "@zepay/kit/parts/icon"
import { Button } from "@zepay/kit/ui/button"
import { toast } from "@zepay/kit/ui/sonner"
import { Spinner } from "@zepay/kit/ui/spinner"
import { Timeline, TimelineContent, TimelineDate, TimelineHeader, TimelineIndicator, TimelineItem, TimelineSeparator, TimelineTitle } from "@zepay/kit/ui/timeline"
import { cn } from "cn"
import { useState } from "react"
import { known } from "#app/search.ts"
import { useRead, useWrite } from "#data/client.ts"
import { givenBackOf, ownDetailsOf, shopperOf, statusOf, storyOf, takenOf, titleOf } from "#domain/payment.ts"
import type { Step, Tone } from "#domain/payment.ts"
import { whenOf } from "#domain/when.ts"
import { shortId } from "#domain/words.ts"
import { Confirm } from "#parts/confirm.tsx"
import { CopyIcon } from "#parts/copy.tsx"
import { Fact, Facts } from "#parts/facts.tsx"
import { Failure } from "#parts/failure.tsx"
import { LoadingRows } from "#parts/loading.tsx"
import { MethodName } from "#parts/payment-row.tsx"
import { ProviderName, useProviders } from "#parts/provider.tsx"
import type { ProviderAccount } from "#parts/provider.tsx"
import { Status } from "#parts/status.tsx"
import { Refund } from "./Refund.tsx"

const dots = {
  good: "bg-primary",
  bad: "bg-destructive",
  you: "bg-warning",
  wait: "bg-warning",
  quiet: "bg-faint"
} as const satisfies Record<Tone, string>

const Story = ({ steps }: { readonly steps: ReadonlyArray<Step> }) => (
  <Timeline defaultValue={steps.length} className="mt-7">
    {steps.map((step, index) => (
      <TimelineItem key={step.id} step={index + 1} className="group-data-[orientation=vertical]/timeline:not-last:pb-5">
        <TimelineHeader>
          <TimelineSeparator className="bg-border!" />
          <TimelineIndicator className={cn("top-1.5! -left-5! size-[9px]! border-none", dots[step.tone])} />
          <TimelineTitle className="text-[14px]">{step.title}</TimelineTitle>
        </TimelineHeader>
        {step.note === undefined ? null : <TimelineContent className="text-[13px] text-pretty break-words">{step.note}</TimelineContent>}
        <TimelineDate className="mt-0.5 mb-0 text-[12px] text-small">{whenOf(step.at)}</TimelineDate>
      </TimelineItem>
    ))}
  </Timeline>
)

/** Why the payment went to this provider, and who else was ranked. */
const WhyProvider = ({ attempt, providerOf }: { readonly attempt: PaymentAttempt; readonly providerOf: (id: string) => ProviderAccount }) =>
  attempt.routingDecision === undefined ? null : (
    <details className="group border-b py-2.5 text-[13px]">
      <summary className="cursor-pointer rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
        Why {providerOf(attempt.connectorAccountId).name}?
      </summary>
      <p className="mt-2 text-pretty">{attempt.routingDecision.reason}</p>
      <ol className="mt-3 space-y-2">
        {attempt.routingDecision.candidates.map((candidate) => (
          <li key={candidate.connectorAccountId} className="flex items-start justify-between gap-3">
            <span className="min-w-0">
              <ProviderName {...providerOf(candidate.connectorAccountId)} />
              <span className="block pl-7 text-[12px] text-pretty text-small">{candidate.reason}</span>
            </span>
            <span className="tnum shrink-0">{Math.round(candidate.score * 100)}%</span>
          </li>
        ))}
      </ol>
    </details>
  )

const subscriptionIdOf = known(SubscriptionId)

const labelOf = (key: string): string => `${key.charAt(0).toUpperCase()}${key.slice(1).replaceAll("_", " ")}`

const cancelable: ReadonlySet<PaymentView["state"]> = new Set(["requires_payment_method", "requires_confirmation", "requires_action"])

interface ActionsProps {
  readonly payment: PaymentView
  readonly taken: bigint
  readonly givenBack: bigint
}

const Actions = ({ payment, taken, givenBack }: ActionsProps) => {
  const [asking, setAsking] = useState<"refund" | "cancel">()
  const take = useWrite((zepay) => zepay.payments.capture(payment.id), ["payments", "analytics"])
  const cancel = useWrite((zepay) => zepay.payments.cancel(payment.id), ["payments"])
  const currency = payment.amount.currency
  const held = payment.state === "requires_capture"
  const inReview = held && payment.fraud?.decision === "review"
  const untaken = payment.state === "partially_captured" ? payment.amount.amount - taken : payment.amount.amount
  const canTake = held || (payment.state === "partially_captured" && untaken > 0n)
  const left = taken - givenBack
  const canCancel = held || cancelable.has(payment.state)
  if (!canTake && !canCancel && left <= 0n) {
    return null
  }
  return (
    <footer className="space-y-3 border-t p-4">
      {take.error === null ? null : <Failure failure={take.error} />}
      <div className="flex gap-2">
        {canTake ? (
          <Button
            className="flex-1"
            disabled={take.isPending}
            onClick={() => take.mutate(undefined, { onSuccess: () => toast.success(`${formatMoney(makeMoney(untaken, currency))} taken`) })}
          >
            {take.isPending ? <Spinner /> : <Icon icon={CheckmarkCircle02Icon} />}
            {held ? "Take the payment" : `Take the other ${formatMoney(makeMoney(untaken, currency))}`}
          </Button>
        ) : null}
        {canCancel ? (
          <Button variant="outline" className="flex-1" onClick={() => setAsking("cancel")}>
            {inReview ? "Refuse" : "Cancel payment"}
          </Button>
        ) : null}
        {left > 0n ? (
          <Button variant="outline" className="flex-1" onClick={() => setAsking("refund")}>
            <Icon icon={Undo03Icon} />
            Refund
          </Button>
        ) : null}
      </div>
      <Refund open={asking === "refund"} payment={payment} left={makeMoney(left, currency)} close={() => setAsking(undefined)} />
      <Confirm
        open={asking === "cancel"}
        close={() => {
          setAsking(undefined)
          cancel.reset()
        }}
        title={inReview ? "Refuse this payment?" : "Cancel this payment?"}
        text={held ? `${formatMoney(payment.amount)} goes back to ${titleOf(payment)}. They pay nothing.` : "They can no longer pay it. Nothing was charged."}
        yes={inReview ? "Refuse it" : "Cancel it"}
        no="Go back"
        danger
        busy={cancel.isPending}
        failure={cancel.error}
        confirm={() =>
          cancel.mutate(undefined, {
            onSuccess: () => {
              setAsking(undefined)
              toast.success(inReview ? "Refused. The shopper was not charged." : "Canceled. The shopper was not charged.")
            }
          })
        }
      />
    </footer>
  )
}

const Record = ({ payment, close }: { readonly payment: PaymentView; readonly close: () => void }) => {
  const providerOf = useProviders()
  const events = useRead(["payments", "events", payment.id, payment.state, String(payment.refunded?.amount ?? 0n)], (zepay) =>
    zepay.webhooks.listEvents({ q: payment.id, limit: 100 })
  )
  const mine = events.data?.data.filter((event) => event.intentId === payment.id) ?? []
  const steps = storyOf(mine, (id) => providerOf(id).name)
  const status = statusOf(payment)
  const shopper = shopperOf(payment)
  const attempt = payment.attempts.at(-1)
  const taken = takenOf(payment, mine)
  const givenBack = givenBackOf(payment, mine).amount
  const kept = taken.amount - givenBack - (attempt?.fee?.amount?.amount ?? 0n)
  const details = ownDetailsOf(payment)
  const subscriptionId = subscriptionIdOf(payment.metadata["subscription_id"])
  const contact = [shopper.name === undefined ? undefined : shopper.email, shopper.phone].filter((part) => part !== undefined).join(", ")
  return (
    <article aria-label={`Payment from ${titleOf(payment)}`} className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-6 pb-8">
        <div className="mb-5 flex h-7 items-center justify-between">
          <Status label={status.label} tone={status.tone} />
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={close}>
            <Icon icon={Cancel01Icon} />
          </Button>
        </div>
        <Amount money={payment.amount} size="xl" struck={status.tone === "bad"} />
        <h2 className="mt-3 text-[15px] font-medium text-pretty break-words">{titleOf(payment)}</h2>
        {contact === "" ? null : <p className="mt-0.5 text-[13px] break-words text-muted-foreground">{contact}</p>}
        {payment.description === undefined || payment.description === titleOf(payment) ? null : (
          <p className="mt-0.5 text-[13px] text-pretty break-words text-muted-foreground">{payment.description}</p>
        )}
        {events.error === null ? (
          steps.length === 0 ? null : <Story steps={steps} />
        ) : (
          <Failure failure={events.error} again={() => void events.refetch()} className="mt-6" />
        )}
        <div className="mt-7">
          <Facts>
            <Fact label="Paid with">
              <MethodName payment={payment} />
            </Fact>
            {attempt === undefined ? null : (
              <Fact label="Provider">
                <ProviderName {...providerOf(attempt.connectorAccountId)} />
              </Fact>
            )}
            {attempt?.fee?.amount === undefined ? null : (
              <Fact label={attempt.fee.source === "estimated" ? "Fee, estimated" : "Fee"}>
                <Amount money={attempt.fee.amount} />
              </Fact>
            )}
            {taken.amount > 0n && attempt?.fee?.amount !== undefined ? (
              <Fact label="You keep">
                <Amount money={makeMoney(kept < 0n ? 0n : kept, payment.amount.currency)} />
              </Fact>
            ) : null}
            {subscriptionId === undefined ? null : (
              <Fact label="Subscription">
                <Link to="/subscriptions/$id" params={{ id: subscriptionId }} className="font-medium text-primary underline-offset-4 hover:underline">
                  Open
                </Link>
              </Fact>
            )}
            {details.map(([key, value]) => (
              <Fact key={key} label={labelOf(key)}>
                {value}
              </Fact>
            ))}
            <Fact label="Reference">
              <span className="tnum">{shortId(payment.id)}</span>
              <CopyIcon text={payment.id} label="Copy reference" />
            </Fact>
          </Facts>
          {attempt === undefined ? null : <WhyProvider attempt={attempt} providerOf={providerOf} />}
        </div>
      </div>
      <Actions payment={payment} taken={taken.amount} givenBack={givenBack} />
    </article>
  )
}

export interface PaymentDetailProps {
  readonly id: PaymentId
  readonly close: () => void
}

export const PaymentDetail = ({ id, close }: PaymentDetailProps) => {
  const payment = useRead(["payments", "one", id], (zepay) => zepay.payments.get(id))
  if (payment.data !== undefined) {
    return <Record payment={payment.data} close={close} />
  }
  return (
    <div className="p-6">
      <div className="mb-5 flex justify-end">
        <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={close}>
          <Icon icon={Cancel01Icon} />
        </Button>
      </div>
      {payment.error === null ? <LoadingRows /> : <Failure failure={payment.error} again={() => void payment.refetch()} />}
    </div>
  )
}
