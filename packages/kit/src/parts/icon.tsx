import { HugeiconsIcon } from "@hugeicons/react"
import type { IconSvgElement } from "@hugeicons/react"
import { cn } from "cn"

export type IconShape = IconSvgElement

export const Icon = ({ icon, className }: { readonly icon: IconShape; readonly className?: string }) => (
  <HugeiconsIcon icon={icon} strokeWidth={1.8} aria-hidden="true" className={cn("size-4 shrink-0", className)} />
)
