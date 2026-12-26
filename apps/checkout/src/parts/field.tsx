import { Input } from "@zepay/kit/ui/input"
import { Label } from "@zepay/kit/ui/label"
import type { ComponentProps, ReactNode } from "react"

export interface FieldProps {
  readonly id: string
  readonly label: string
  readonly problem?: string | undefined
  readonly hint?: ReactNode
  readonly children: ReactNode
}

export const noteOf = (id: string): string => `${id}-note`

/** A label, its control, and one line under it: the problem, or else the hint. */
export const Field = ({ id, label, problem, hint, children }: FieldProps) => (
  <div className="space-y-2">
    <Label htmlFor={id}>{label}</Label>
    {children}
    {problem === undefined && hint === undefined ? null : (
      <p id={noteOf(id)} className={problem === undefined ? "text-[13px] text-pretty text-muted-foreground" : "text-[13px] text-destructive"}>
        {problem ?? hint}
      </p>
    )}
  </div>
)

export interface TextFieldProps extends Omit<FieldProps, "children">, Omit<ComponentProps<"input">, "id" | "onChange" | "value"> {
  readonly value: string
  readonly change: (value: string) => void
  /** Sits inside the field, at its end. */
  readonly end?: ReactNode
}

export const TextField = ({ id, label, problem, hint, value, change, end, ...input }: TextFieldProps) => (
  <Field id={id} label={label} problem={problem} hint={hint}>
    <div className="relative">
      <Input {...input} id={id} value={value} onChange={(event) => change(event.target.value)} aria-invalid={problem !== undefined} aria-describedby={noteOf(id)} />
      {end === undefined ? null : <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[12px] font-medium text-muted-foreground">{end}</span>}
    </div>
  </Field>
)
