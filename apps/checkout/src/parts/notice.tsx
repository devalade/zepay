import type { ZepayFailure } from "@zepay/sdk/effect"
import type { PaymentIntent } from "@zepay/domain"
import type { ReactNode } from "react"
import { attemptGuidance, failureGuidance, isBlocked, unchargedAdvice } from "#domain/failure.ts"
import type { CheckoutFailure, Guidance, Stage } from "#domain/failure.ts"
import { errorOf } from "#domain/payment.ts"

const closedGuidance = (payment: PaymentIntent): Guidance =>
  payment.state === "canceled"
    ? { title: "The seller canceled this payment", body: "You were not charged.", advice: "Ask the seller for a new payment link.", next: "new_link" }
    : { title: "This payment did not go through", body: "The seller did not get your money.", advice: "Ask the seller for a new payment link.", next: "new_link" }

/** Why a payment ended without being paid. */
export const endOf = (payment: PaymentIntent): Guidance => {
  const error = errorOf(payment)
  return error === undefined || payment.state === "canceled" ? closedGuidance(payment) : attemptGuidance(error, payment.amount.currency, payment.paymentMethod)
}

export const traceOf = (failure: CheckoutFailure | undefined): string | undefined => (failure?._tag === "ApiError" ? failure.traceId : undefined)

export interface NoticeProps {
  readonly failure?: ZepayFailure | undefined
  /** The payment this is about, when it ended without taking money. */
  readonly refused?: PaymentIntent | undefined
  readonly stage: Stage
}

/** What went wrong and what to do next, above the form it concerns. */
export const Notice = ({ failure, refused: ending, stage }: NoticeProps) => {
  const refused = isBlocked(failure) ? undefined : ending
  const ended = refused === undefined ? undefined : endOf(refused)
  const guidance = ended ?? (failure === undefined ? undefined : failureGuidance(failure, stage, undefined))
  if (guidance === undefined) {
    return null
  }
  const trace = refused === undefined ? traceOf(failure) : undefined
  return (
    <div role="alert" className="rounded-xl bg-destructive/6 px-4 py-3.5 text-[13px]">
      <p className="font-medium text-destructive-foreground">{guidance.title}</p>
      <p className="mt-0.5 text-pretty text-muted-foreground">
        {refused === undefined ? `${guidance.body} ${guidance.advice}` : unchargedAdvice}
      </p>
      {trace === undefined ? null : <Trace id={trace} />}
    </div>
  )
}

export const Trace = ({ id }: { readonly id: string }): ReactNode => (
  <p className="mt-2 font-mono text-[12px] break-all text-muted-foreground">Trace ID {id}</p>
)
