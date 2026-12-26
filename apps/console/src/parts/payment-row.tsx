import type { PaymentView } from "@zepay/api-spec"
import { Amount } from "@zepay/kit/parts/amount"
import { MethodMark } from "@zepay/kit/parts/marks"
import { methodDetailOf, methodLabelOf, statusOf, subtitleOf, titleOf } from "#domain/payment.ts"
import { dayOf, whenOf } from "#domain/when.ts"
import { Status } from "./status.tsx"

/** The method a payment used, with its mark: `Wave +229 01 98 •• •• 76`. */
export const MethodName = ({ payment }: { readonly payment: PaymentView }) => (
  <span className="flex min-w-0 items-center gap-2">
    <MethodMark method={payment.paymentMethod} />
    <span className="shrink-0">{methodLabelOf(payment.paymentMethod)}</span>
    <span className="tnum truncate text-muted-foreground">{methodDetailOf(payment.paymentMethod)}</span>
  </span>
)

export const paymentRow =
  "grid min-h-[60px] grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-3 border-t outline-none hover:bg-muted/60 focus-visible:bg-muted"

/** One payment in a list: who, what for, how much, and its state when it is not simply paid. */
export const PaymentRow = ({ payment }: { readonly payment: PaymentView }) => {
  const { label, tone } = statusOf(payment)
  const quiet = label === "Paid"
  return (
    <>
      <MethodMark method={payment.paymentMethod} className="size-7 rounded-lg" />
      <span className="min-w-0">
        <span className="block truncate font-medium">{titleOf(payment)}</span>
        <span className="block truncate text-[13px] text-muted-foreground">{subtitleOf(payment) ?? methodLabelOf(payment.paymentMethod)}</span>
      </span>
      <span className="flex items-center gap-3">
        {quiet ? null : (
          <span className="hidden sm:block">
            <Status label={label} tone={tone} />
          </span>
        )}
        <span className="text-right">
          <Amount money={payment.amount} struck={tone === "bad"} />
          <span className="block text-[12px] whitespace-nowrap text-small">
            <span className="hidden sm:inline">{whenOf(payment.createdAt)}</span>
            <span className="sm:hidden">{quiet ? dayOf(payment.createdAt) : label}</span>
          </span>
        </span>
      </span>
    </>
  )
}
