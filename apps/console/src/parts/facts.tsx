import type { ReactNode } from "react"

/** Label on the left, value on the right, a hairline between. */
export const Facts = ({ children }: { readonly children: ReactNode }) => (
  <dl className="divide-y border-y text-[13px]">{children}</dl>
)

export const Fact = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <div className="flex min-h-10 items-center justify-between gap-4 py-2">
    <dt className="shrink-0 text-muted-foreground">{label}</dt>
    <dd className="flex min-w-0 items-center gap-2 text-right break-words">{children}</dd>
  </div>
)
