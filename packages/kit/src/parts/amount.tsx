import { formatAmount } from "@zepay/domain"
import type { Money } from "@zepay/domain"
import { cn } from "cn"

const sizes = {
  sm: { figure: "text-[14px] font-medium", currency: "text-[11px]" },
  md: { figure: "font-display text-[22px] font-medium tracking-[-0.02em]", currency: "text-[12px]" },
  xl: { figure: "font-display text-[40px] leading-none font-medium tracking-[-0.025em]", currency: "text-[15px]" }
} as const

export interface AmountProps {
  readonly money: Money
  readonly size?: keyof typeof sizes
  /** Money that never moved, such as a declined payment. */
  readonly struck?: boolean
  readonly className?: string
}

/** Money is the largest thing where it shows, and its currency the smallest. */
export const Amount = ({ money, size = "sm", struck = false, className }: AmountProps) => (
  <span
    className={cn(
      "tnum inline-flex items-baseline gap-1.5 whitespace-nowrap",
      sizes[size].figure,
      struck && "text-faint line-through",
      className
    )}
  >
    <span className={cn("font-sans font-normal tracking-normal text-muted-foreground", sizes[size].currency)}>
      {money.currency}
    </span>
    {formatAmount(money.amount, money.currency)}
  </span>
)
