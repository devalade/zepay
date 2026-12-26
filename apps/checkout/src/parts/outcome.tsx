import { ArrowUpRight01Icon, Cancel01Icon, Clock01Icon, Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons"
import type { PaymentIntent } from "@zepay/domain"
import { formatAmount } from "@zepay/domain"
import { Icon } from "@zepay/kit/parts/icon"
import type { IconShape } from "@zepay/kit/parts/icon"
import { MethodMark } from "@zepay/kit/parts/marks"
import { Button, buttonVariants } from "@zepay/kit/ui/button"
import { Spinner } from "@zepay/kit/ui/spinner"
import { cn } from "cn"
import { DateTime } from "effect"
import { useEffect, useState } from "react"
import type { ReactNode } from "react"
import type { Stage } from "#data/pay.ts"
import { failureGuidance, isBlocked, unchargedAdvice } from "#domain/failure.ts"
import { networkName } from "#domain/method.ts"
import { actionOf, checksInARow, endedUncharged, isWebAddress } from "#domain/payment.ts"
import { endOf } from "./notice.tsx"
import { Title } from "./page.tsx"

const tones = {
  good: "bg-success/10 text-success",
  calm: "bg-accent text-primary",
  bad: "bg-destructive/8 text-destructive"
} as const

const Badge = ({ icon, tone }: { readonly icon: IconShape; readonly tone: keyof typeof tones }) => (
  <span className={cn("mb-5 grid size-11 place-items-center rounded-full", tones[tone])}>
    <Icon icon={icon} className="size-5" />
  </span>
)

const Reference = ({ id }: { readonly id: string }) => {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex items-center justify-between gap-3 border-t pt-3.5 text-[13px]">
      <span className="text-muted-foreground">Reference</span>
      <span className="flex min-w-0 items-center gap-1">
        <span className="truncate font-mono text-[12px]">{id}</span>
        <Button variant="ghost" size="icon-sm" aria-label={copied ? "Copied" : "Copy reference"} onClick={() => void navigator.clipboard.writeText(id).then(() => setCopied(true), () => setCopied(false))}>
          <Icon icon={copied ? Tick02Icon : Copy01Icon} />
        </Button>
      </span>
    </div>
  )
}

const longDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })

export const dayOf = (moment: DateTime.DateTime): string => longDay.format(DateTime.toEpochMillis(moment))

const figureOf = (payment: PaymentIntent): string => `${payment.amount.currency} ${formatAmount(payment.amount.amount, payment.amount.currency)}`

export interface PaidProps {
  readonly stage: Extract<Stage, { readonly at: "paid" }>
  readonly seller: string
  readonly go: (address: string) => void
}

/** How long the good news stays before the shopper goes back to the shop. */
const beforeLeaving = 4000

export const Paid = ({ stage: { payment, summary }, seller, go }: PaidProps) => {
  const back = summary?.returnUrl !== undefined && isWebAddress(summary.returnUrl) ? summary.returnUrl : undefined
  useEffect(() => {
    if (back === undefined) {
      return undefined
    }
    const timer = setTimeout(() => go(back), beforeLeaving)
    return () => clearTimeout(timer)
  }, [back, go])
  const held = payment.state === "requires_capture"
  return (
    <section role="status">
      <Badge icon={Tick02Icon} tone="good" />
      <Title inside lead={held ? `${figureOf(payment)} approved.` : `${figureOf(payment)} paid.`} rest={held ? `${seller} takes it when your order is ready.` : `${seller} has your payment.`} />
      <div className="mt-5 space-y-1.5 text-pretty text-muted-foreground">
        {summary?.receiptEmail === undefined ? null : (
          <p>
            Your receipt is on its way to <span className="font-medium wrap-anywhere text-foreground">{summary.receiptEmail}</span>.
          </p>
        )}
        {summary?.interval === undefined || summary.renewsAt === undefined ? null : <p>Your next payment is on {dayOf(summary.renewsAt)}.</p>}
      </div>
      {back === undefined ? null : (
        <a href={back} className={cn(buttonVariants(), "mt-6 w-full")}>
          Back to {seller}
        </a>
      )}
      {summary?.manageUrl === undefined ? null : (
        <a href={summary.manageUrl} className={cn(buttonVariants({ variant: "outline" }), back === undefined ? "mt-6 w-full" : "mt-3 w-full")}>
          Manage subscription
        </a>
      )}
      <div className="mt-6">
        <Reference id={payment.id} />
      </div>
    </section>
  )
}

export interface WaitingProps {
  readonly stage: Extract<Stage, { readonly at: "waiting" }>
  readonly check: () => void
}

const StillWaiting = ({ stage, check }: WaitingProps) => {
  const guidance = stage.failure === undefined ? undefined : failureGuidance(stage.failure, "refresh", stage.payment.amount.currency)
  if (guidance === undefined && stage.checks < checksInARow) {
    return (
      <p role="status" className="flex items-center gap-2.5 text-[13px] text-muted-foreground">
        <Spinner />
        This page changes by itself.
      </p>
    )
  }
  return (
    <div className="space-y-3">
      <p role="alert" className="text-[13px] text-pretty text-muted-foreground">
        {guidance === undefined ? "No answer yet. Your payment is still open." : guidance.title}
      </p>
      <Button variant="outline" className="w-full" onClick={check}>
        Check again
      </Button>
    </div>
  )
}

interface AskProps {
  readonly mark: ReactNode
  readonly lead: string
  readonly rest?: string | undefined
  readonly text?: string
  readonly children?: ReactNode
}

const Ask = ({ mark, lead, rest, text, children }: AskProps) => (
  <section>
    {mark}
    <Title inside lead={lead} rest={rest} />
    {text === undefined ? null : <p className="mt-4 text-pretty text-muted-foreground">{text}</p>}
    <div className="mt-6 space-y-5">{children}</div>
  </section>
)

/** The payment waits for someone: the shopper, on a phone or at the bank, or the bank itself. */
export const Waiting = ({ stage, check }: WaitingProps) => {
  const { payment } = stage
  const action = actionOf(payment)
  const still = <StillWaiting stage={stage} check={check} />
  const clock = <Badge icon={Clock01Icon} tone="calm" />
  switch (action?._tag) {
    case "await_mobile_confirmation": {
      const method = payment.paymentMethod
      return (
        <Ask
          mark={<MethodMark method={method} className="mb-5 size-11 rounded-xl" />}
          lead="Say yes on your phone."
          rest={method?._tag === "mobile_money" ? `${networkName(method.provider)} is asking ${method.phoneNumber}.` : undefined}
          text={action.message}
        >
          {still}
        </Ask>
      )
    }
    case "display_otp":
      return (
        <Ask mark={clock} lead="Your bank sent you a code." rest="Give it to your bank, not here." text={action.message}>
          {still}
        </Ask>
      )
    case "redirect_to_url":
      return (
        <Ask mark={clock} lead="One more step." rest="Finish on the next page, then you come back here.">
          {isWebAddress(action.url) ? (
            <a href={action.url} rel="noreferrer" className={cn(buttonVariants(), "w-full")}>
              Continue
              <Icon icon={ArrowUpRight01Icon} />
            </a>
          ) : null}
          {still}
        </Ask>
      )
    case undefined:
      return (
        <Ask mark={clock} lead={`${figureOf(payment)} sent.`} rest="Waiting for the answer.">
          {still}
        </Ask>
      )
  }
}

export interface ClosedProps {
  readonly stage: Extract<Stage, { readonly at: "closed" }>
  /** Pays again: a link to the product's page, or the form on this one. */
  readonly again?: string | (() => void) | undefined
  /** Reads the payment once more, when nobody knows yet if money moved. */
  readonly check: () => void
}

export const Closed = ({ stage: { payment, failure }, again, check }: ClosedProps) => {
  const blocked = failure !== undefined && isBlocked(failure)
  const { title, body, advice, next } = blocked ? failureGuidance(failure, "confirm", undefined) : endOf(payment)
  const safe = endedUncharged(payment) && again !== undefined
  return (
    <section role="alert">
      <Badge icon={Cancel01Icon} tone="bad" />
      <Title inside lead={`${title.replace(/\.$/u, "")}.`} />
      <p className="mt-4 text-pretty text-muted-foreground">
        {body} {safe && !blocked ? unchargedAdvice : advice}
      </p>
      {safe && typeof again === "string" ? (
        <a href={again} className={cn(buttonVariants(), "mt-6 w-full")}>
          Try again
        </a>
      ) : null}
      {safe && typeof again === "function" ? (
        <Button className="mt-6 w-full" onClick={again}>
          Try again
        </Button>
      ) : null}
      {next === "check_status" ? (
        <Button variant="outline" className="mt-6 w-full" onClick={check}>
          Check again
        </Button>
      ) : null}
      <div className="mt-6">
        <Reference id={payment.id} />
      </div>
    </section>
  )
}
