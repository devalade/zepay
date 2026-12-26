import type { CheckoutSessionView } from "@zepay/api-spec"
import type { CheckoutSessionId } from "@zepay/domain"
import { formatAmount } from "@zepay/domain"
import { Result } from "effect"
import { useCallback } from "react"
import type { Gateway } from "#data/gateway.ts"
import { useLoad } from "#data/load.ts"
import { stageOf, usePay } from "#data/pay.ts"
import type { Today } from "#domain/card.ts"
import { BadPaymentLink } from "#domain/failure.ts"
import { pickable } from "#domain/method.ts"
import { pageOf } from "#domain/payment.ts"
import { DeadEnd, LoadingPage } from "#parts/loading.tsx"
import { Notice } from "#parts/notice.tsx"
import { Order } from "#parts/order.tsx"
import { Closed, Paid, Waiting } from "#parts/outcome.tsx"
import { TwoSides } from "#parts/page.tsx"
import { PayForm } from "#parts/pay-form.tsx"

interface PageProps {
  readonly gateway: Gateway
  readonly today: Today
}

const Paying = ({ gateway, today, session, view }: PageProps & { readonly session: CheckoutSessionId; readonly view: CheckoutSessionView }) => {
  const { payment, summary } = view
  const { stage, pay, check } = usePay({
    gateway,
    start: stageOf(payment, 0, summary),
    session,
    currency: payment.amount.currency
  })
  const { amount } = payment
  const pictures = summary.images ?? (summary.imageUrl === undefined ? [] : [summary.imageUrl])

  const step = () => {
    switch (stage.at) {
      case "paid":
        return <Paid stage={{ summary, ...stage }} seller={summary.sellerName} go={gateway.go} />
      case "waiting":
        return <Waiting stage={stage} check={check} />
      case "closed":
        return <Closed payment={stage.payment} again={pageOf(stage.payment)} check={check} />
      case "form":
      case "sending":
        return (
          <div className="space-y-5">
            {stage.at === "form" ? <Notice failure={stage.failure} stage="confirm" /> : null}
            <PayForm
              amount={amount}
              interval={summary.interval}
              methods={pickable}
              preset={payment.paymentMethod}
              today={today}
              sending={stage.at === "sending"}
              pay={(chosen) => void pay(chosen, () => Promise.resolve(Result.succeed(session)))}
              terms={(byCard) =>
                summary.interval === undefined ? null : (
                  <p className="text-[13px] text-pretty text-muted-foreground">
                    {summary.sellerName} {byCard ? "may charge you" : "will send you a link to pay"} {amount.currency} {formatAmount(amount.amount, amount.currency)} every {summary.interval} until you cancel.
                  </p>
                )
              }
            >
              {summary.receiptEmail === undefined ? null : (
                <p className="text-muted-foreground">
                  Your receipt goes to <span className="font-medium wrap-anywhere text-foreground">{summary.receiptEmail}</span>.
                </p>
              )}
            </PayForm>
          </div>
        )
    }
  }

  return (
    <TwoSides
      order={
        <Order
          seller={summary.sellerName}
          product={summary.productName}
          description={summary.description}
          pictures={pictures}
          amount={amount}
          interval={summary.interval}
          from={summary.convertedFrom}
        />
      }
    >
      <title>{`${summary.productName} · ${summary.sellerName}`}</title>
      {step()}
    </TwoSides>
  )
}

const OpenCheckout = ({ session, ...page }: PageProps & { readonly session: CheckoutSessionId }) => {
  const { gateway } = page
  const { data, failure } = useLoad(useCallback(() => gateway.session(session), [gateway, session]))
  if (data !== undefined) {
    return <Paying {...page} session={session} view={data} />
  }
  return failure === undefined ? <LoadingPage /> : <DeadEnd failure={failure} />
}

/** One payment that already exists: a renewal, a payment the seller's app made, or one coming back from a bank. */
export const CheckoutPage = ({ session, ...page }: PageProps & { readonly session: CheckoutSessionId | undefined }) =>
  session === undefined ? <DeadEnd failure={new BadPaymentLink()} /> : <OpenCheckout {...page} session={session} />
