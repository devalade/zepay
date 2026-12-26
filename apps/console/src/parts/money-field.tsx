import type { CurrencyCode } from "@zepay/domain"
import { exponentOf, fromMinor, toMinor } from "@zepay/domain"
import { NumberField, NumberFieldGroup, NumberFieldInput } from "@zepay/kit/ui/number-field"
import { Label } from "@zepay/kit/ui/label"
import { CurrencyMark } from "@zepay/kit/parts/marks"
import { Option } from "effect"
import type { ReactNode } from "react"

export interface MoneyFieldProps {
  readonly id: string
  readonly label: string
  readonly currency: CurrencyCode
  /** Whole minor units, or nothing typed yet. */
  readonly value: bigint | undefined
  readonly change: (value: bigint | undefined) => void
  readonly problem?: string | undefined
  readonly hint?: ReactNode
  readonly autoFocus?: boolean
}

/** An amount in one currency. It is typed in francs or naira and kept in whole minor units. */
export const MoneyField = ({ id, label, currency, value, change, problem, hint, autoFocus = false }: MoneyFieldProps) => {
  const digits = exponentOf(currency)
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <NumberField
        id={id}
        value={value === undefined ? null : Number(fromMinor(value, currency))}
        onValueChange={(next) => change(next === null ? undefined : Option.getOrUndefined(toMinor(next.toFixed(digits), currency)))}
        min={0}
        step={digits === 0 ? 100 : 1}
        locale="en-US"
        format={{ minimumFractionDigits: 0, maximumFractionDigits: digits }}
      >
        <NumberFieldGroup className="items-center pl-2.5">
          <span className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
            <CurrencyMark currency={currency} />
            {currency}
          </span>
          <NumberFieldInput autoFocus={autoFocus} aria-invalid={problem !== undefined} aria-describedby={`${id}-note`} className="text-left" />
        </NumberFieldGroup>
      </NumberField>
      <p id={`${id}-note`} className={problem === undefined ? "text-[13px] text-muted-foreground" : "text-[13px] text-destructive"}>
        {problem ?? hint}
      </p>
    </div>
  )
}
