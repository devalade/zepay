import type { ConnectorAccount } from "@zepay/api-spec"
import type { CurrencyCode, FeeSchedule } from "@zepay/domain"
import { makeMoney } from "@zepay/domain"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@zepay/kit/ui/input-group"
import { toast } from "@zepay/kit/ui/sonner"
import { useState } from "react"
import { useWrite } from "#data/client.ts"
import { CurrencySelect } from "#parts/currency-select.tsx"
import { Field, noteOf } from "#parts/field.tsx"
import { SheetForm } from "#parts/form-sheet.tsx"
import { MoneyField, sameNumber } from "#parts/money-field.tsx"

const basisPointsOf = (typed: string): number | undefined => {
  const text = typed.trim().replace(",", ".")
  if (text === "") {
    return 0
  }
  const points = /^\d{1,3}(?:\.\d{1,2})?$/u.test(text) ? Math.round(Number(text) * 100) : undefined
  return points === undefined || points > 10_000 ? undefined : points
}

const amountIn = (moneys: FeeSchedule["fixed"] | undefined, currency: CurrencyCode): bigint | undefined => moneys?.find((entry) => entry.currency === currency)?.amount

/** The list with this currency's amount set, or taken out when there is none. */
const withAmount = (moneys: FeeSchedule["fixed"] | undefined, currency: CurrencyCode, amount: bigint | undefined): FeeSchedule["fixed"] => [
  ...(amount === undefined || amount === 0n ? [] : [makeMoney(amount, currency)]),
  ...(moneys ?? []).filter((entry) => entry.currency !== currency)
]

export interface FeesFormProps {
  readonly account: ConnectorAccount
  readonly name: string
  readonly currency: CurrencyCode
  readonly close: () => void
}

export const FeesForm = ({ account, name, currency: usual, close }: FeesFormProps) => {
  const fees = account.feeSchedule
  const [first] = useState(() => {
    const currency = fees?.fixed[0]?.currency ?? fees?.cap[0]?.currency ?? usual
    return { percent: fees === undefined || fees.basisPoints === 0 ? "" : String(fees.basisPoints / 100), currency, fixed: amountIn(fees?.fixed, currency), cap: amountIn(fees?.cap, currency) }
  })
  const [draft, setDraft] = useState(first)
  const [checked, setChecked] = useState(false)
  const basisPoints = basisPointsOf(draft.percent)
  const badPercent = checked && basisPoints === undefined
  const save = useWrite((zepay, feeSchedule: FeeSchedule) => zepay.connectorAccounts.update(account.id, { feeSchedule }), ["connectors"], () => {
    toast.success("Fees saved")
    close()
  })
  return (
    <SheetForm
      title={`What ${name} charges you`}
      text="Used to estimate fees until they tell us the real one."
      save="Save fees"
      busy={save.isPending}
      failure={save.error}
      changed={draft !== first}
      submit={() => {
        setChecked(true)
        if (basisPoints !== undefined) {
          save.mutate({ basisPoints, fixed: withAmount(fees?.fixed, draft.currency, draft.fixed), cap: withAmount(fees?.cap, draft.currency, draft.cap) })
        }
      }}
    >
      <Field id="fee-percent" label="Part of each payment" problem={badPercent ? "Enter a percentage, like 1.5." : undefined}>
        <InputGroup>
          <InputGroupInput
            id="fee-percent"
            inputMode="decimal"
            autoFocus
            autoComplete="off"
            placeholder="0"
            value={draft.percent}
            aria-invalid={badPercent}
            aria-describedby={noteOf("fee-percent")}
            onChange={(event) => setDraft({ ...draft, percent: event.target.value })}
          />
          <InputGroupAddon align="inline-end">%</InputGroupAddon>
        </InputGroup>
      </Field>
      <Field id="fee-currency" label="Currency">
        <CurrencySelect
          value={draft.currency}
          change={(currency) =>
            setDraft({
              ...draft,
              currency,
              fixed: amountIn(fees?.fixed, currency) ?? sameNumber(draft.fixed, draft.currency, currency),
              cap: amountIn(fees?.cap, currency) ?? sameNumber(draft.cap, draft.currency, currency)
            })
          }
        />
      </Field>
      <MoneyField id="fee-fixed" label="Plus, on each payment" currency={draft.currency} value={draft.fixed} change={(fixed) => setDraft({ ...draft, fixed })} />
      <MoneyField id="fee-cap" label="Never more than" currency={draft.currency} value={draft.cap} change={(cap) => setDraft({ ...draft, cap })} hint="Leave it empty when there is no limit." />
    </SheetForm>
  )
}
