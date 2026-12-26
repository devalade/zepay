import { Label } from "@zepay/kit/ui/label"
import type { ReactNode } from "react"

export interface FieldProps {
  readonly id: string
  readonly label: ReactNode
  readonly optional?: boolean
  readonly problem?: string | undefined
  readonly hint?: ReactNode
  /** The control. Give it `id`, and `aria-describedby={noteOf(id)}` when it has a hint. */
  readonly children: ReactNode
}

export const noteOf = (id: string): string => `${id}-note`

/** A label, its control, and one line under it: the problem, or else the hint. */
export const Field = ({ id, label, optional = false, problem, hint, children }: FieldProps) => (
  <div className="space-y-2">
    <Label htmlFor={id}>
      {label}
      {optional ? <span className="font-normal text-muted-foreground">optional</span> : null}
    </Label>
    {children}
    {problem === undefined && hint === undefined ? null : (
      <p id={noteOf(id)} className={problem === undefined ? "text-[13px] text-pretty text-muted-foreground" : "text-[13px] text-destructive"}>
        {problem ?? hint}
      </p>
    )}
  </div>
)
