import type { PaymentView } from "@zepay/api-spec"
import { formatMoney, makeMoney } from "@zepay/domain"
import type { Money } from "@zepay/domain"
import { Button } from "@zepay/kit/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@zepay/kit/ui/dialog"
import { Input } from "@zepay/kit/ui/input"
import { Label } from "@zepay/kit/ui/label"
import { toast } from "@zepay/kit/ui/sonner"
import { Spinner } from "@zepay/kit/ui/spinner"
import { useState } from "react"
import { useWrite } from "#data/client.ts"
import { methodLabelOf, titleOf } from "#domain/payment.ts"
import { Failure } from "#parts/failure.tsx"
import { MoneyField } from "#parts/money-field.tsx"

export interface RefundProps {
  readonly payment: PaymentView
  /** What can still go back. */
  readonly left: Money
  readonly close: () => void
}

const RefundForm = ({ payment, left, close }: RefundProps) => {
  const [amount, setAmount] = useState<bigint | undefined>(left.amount)
  const [reason, setReason] = useState("")
  const refund = useWrite(
    (zepay, money: Money) =>
      zepay.refunds.create({ paymentId: payment.id, amount: money, ...(reason.trim() === "" ? undefined : { reason: reason.trim() }) }),
    ["payments", "analytics"]
  )
  const wrong = amount === undefined || amount <= 0n || amount > left.amount
  const money = makeMoney(amount ?? 0n, left.currency)
  return (
    <form
      noValidate
      className="contents"
      onSubmit={(event) => {
        event.preventDefault()
        if (!wrong && !refund.isPending) {
          refund.mutate(money, {
            onSuccess: () => {
              toast.success(`${formatMoney(money)} refunded to ${titleOf(payment)}`)
              close()
            }
          })
        }
      }}
    >
      <div className="space-y-4">
        <MoneyField
          id="refund-amount"
          label="Amount"
          autoFocus
          currency={left.currency}
          value={amount}
          change={setAmount}
          problem={wrong ? `Enter an amount up to ${formatMoney(left)}.` : undefined}
          hint={amount === left.amount ? left.amount === payment.amount.amount ? "Everything they paid." : "Everything that is left." : `${formatMoney(makeMoney(left.amount - (amount ?? 0n), left.currency))} stays with you.`}
        />
        <div className="space-y-2">
          <Label htmlFor="refund-reason">
            Reason <span className="font-normal text-muted-foreground">optional</span>
          </Label>
          <Input id="refund-reason" value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} />
        </div>
        {refund.error === null ? null : <Failure failure={refund.error} />}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close} disabled={refund.isPending}>
          Keep the money
        </Button>
        <Button type="submit" disabled={wrong || refund.isPending}>
          {refund.isPending ? <Spinner /> : null}
          {wrong ? "Refund" : `Refund ${formatMoney(money)}`}
        </Button>
      </DialogFooter>
    </form>
  )
}

export const Refund = ({ open, ...props }: RefundProps & { readonly open: boolean }) => (
  <Dialog
    open={open}
    onOpenChange={(next) => {
      if (!next) {
        props.close()
      }
    }}
  >
    <DialogContent className="gap-5 sm:max-w-sm">
      <DialogHeader>
        <DialogTitle>Refund {titleOf(props.payment)}</DialogTitle>
        <DialogDescription>It goes back the way they paid: {methodLabelOf(props.payment.paymentMethod)}. You cannot undo it.</DialogDescription>
      </DialogHeader>
      <RefundForm {...props} />
    </DialogContent>
  </Dialog>
)
