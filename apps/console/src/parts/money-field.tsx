import type { CurrencyCode } from "@zepay/domain"
import { exponentOf, fromMinor, toMinor } from "@zepay/domain"
import { CurrencyMark } from "@zepay/kit/parts/marks"
import { NumberField, NumberFieldGroup, NumberFieldInput } from "@zepay/kit/ui/number-field"
import { Option } from "effect"
import type { ReactNode } from "react"
import { Field, noteOf } from "./field.tsx"

/** The number as typed, kept when only its currency changes: 25,000 stays 25,000. */
export const sameNumber = (value: bigint | undefined, from: CurrencyCode, to: CurrencyCode): bigint | undefined =>
  value === undefined ? undefined : Option.getOrUndefined(toMinor(Number(fromMinor(value, from)).toFixed(exponentOf(to)), to))

export interface MoneyInputProps {
  readonly id: string
  readonly currency: CurrencyCode
  /** Whole minor units, or nothing typed yet. */
  readonly value: bigint | undefined
  readonly change: (value: bigint | undefined) => void
  readonly invalid?: boolean
  readonly label?: string
  readonly autoFocus?: boolean
  /** Shows the currency inside, when nothing beside the field does. */
  readonly named?: boolean
}

/** An amount in one currency. It is typed in francs or naira and kept in whole minor units. */
export const MoneyInput = ({ id, currency, value, change, invalid = false, label, autoFocus = false, named = false }: MoneyInputProps) => {
  const digits = exponentOf(currency)
  return (
    <NumberField
      id={id}
      value={value === undefined ? null : Number(fromMinor(value, currency))}
      onValueChange={(next) => change(next === null ? undefined : Option.getOrUndefined(toMinor(next.toFixed(digits), currency)))}
      min={0}
      step={digits === 0 ? 100 : 1}
      locale="en-US"
      format={{ minimumFractionDigits: 0, maximumFractionDigits: digits }}
      className="min-w-0 flex-1"
    >
      <NumberFieldGroup className={named ? "items-center pl-2.5" : undefined}>
        {named ? (
          <span className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
            <CurrencyMark currency={currency} />
            {currency}
          </span>
        ) : null}
        <NumberFieldInput autoFocus={autoFocus} aria-label={label} aria-invalid={invalid} aria-describedby={noteOf(id)} className="text-left" />
      </NumberFieldGroup>
    </NumberField>
  )
}

export interface MoneyFieldProps extends Omit<MoneyInputProps, "invalid" | "label" | "named"> {
  readonly label: string
  readonly problem?: string | undefined
  readonly hint?: ReactNode
}

export const MoneyField = ({ label, problem, hint, ...input }: MoneyFieldProps) => (
  <Field id={input.id} label={label} problem={problem} hint={hint}>
    <MoneyInput {...input} named invalid={problem !== undefined} />
  </Field>
)
