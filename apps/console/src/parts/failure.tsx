import type { ZepayFailure } from "@zepay/sdk/effect"
import { Button } from "@zepay/kit/ui/button"
import { cn } from "cn"
import type { ReactNode } from "react"
import { describeFailure } from "#domain/failure.ts"

export interface FailureProps {
  readonly failure: ZepayFailure
  readonly again?: () => void
  readonly className?: string
}

/** What went wrong, what to do next, and the trace ID support will ask for. */
export const Failure = ({ failure, again, className }: FailureProps) => {
  const { title, action, traceId, retryable } = describeFailure(failure)
  return (
    <div role="alert" className={cn("rounded-xl bg-destructive/6 px-4 py-3.5 text-[13px]", className)}>
      <p className="font-medium text-destructive-foreground">{title}</p>
      <p className="mt-0.5 text-pretty text-muted-foreground">{action}</p>
      {traceId === undefined ? null : <p className="mt-1.5 text-[12px] break-all text-small">Trace ID {traceId}</p>}
      {again === undefined || !retryable ? null : (
        <Button variant="outline" size="sm" className="mt-3" onClick={again}>
          Try again
        </Button>
      )}
    </div>
  )
}

/** Nothing here yet: one line, and one thing to do about it. */
export const Empty = ({ children, action }: { readonly children: ReactNode; readonly action?: ReactNode }) => (
  <div className="flex flex-col items-start gap-3 border-t px-5 py-10 text-muted-foreground md:px-8">
    <p>{children}</p>
    {action}
  </div>
)
