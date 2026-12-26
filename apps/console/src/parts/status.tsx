import { Badge } from "@zepay/kit/ui/badge"
import type { Tone } from "#domain/payment.ts"

const variants = {
  good: "success-light",
  bad: "destructive-light",
  you: "warning-light",
  wait: "secondary",
  quiet: "secondary"
} as const satisfies Record<Tone, string>

export const Status = ({ label, tone }: { readonly label: string; readonly tone: Tone }) => (
  <Badge variant={variants[tone]} size="lg" radius="full" className="px-2 font-medium">
    {label}
  </Badge>
)
