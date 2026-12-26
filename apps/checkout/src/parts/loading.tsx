import { Skeleton } from "@zepay/kit/ui/skeleton"
import type { ReactNode } from "react"
import type { CheckoutFailure } from "#domain/failure.ts"
import { failureGuidance } from "#domain/failure.ts"
import { Trace, traceOf } from "./notice.tsx"
import { OneSheet, Title, TwoSides } from "./page.tsx"

/** The page's own shape while it loads. It waits a moment first, so a quick answer never flashes it. */
export const LoadingPage = () => (
  <div role="status" aria-label="Loading" className="fill-mode-backwards delay-300 duration-300 animate-in fade-in">
    <TwoSides
      order={
        <>
          <Skeleton className="h-6 w-3/5" />
          <Skeleton className="h-10 w-2/5" />
          <Skeleton className="hidden aspect-[4/3] w-full rounded-xl md:block" />
        </>
      }
    >
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full" />
    </TwoSides>
  </div>
)

/** The link leads nowhere, or could not be read. */
export const DeadEnd = ({ failure, children }: { readonly failure: CheckoutFailure; readonly children?: ReactNode }) => {
  const { title, body, advice } = failureGuidance(failure, "load", undefined)
  const trace = traceOf(failure)
  return (
    <OneSheet>
      <title>{title}</title>
      <div role="alert">
        <Title lead={`${title.replace(/\.$/u, "")}.`} />
        <p className="mt-4 text-pretty text-muted-foreground">
          {body} {advice}
        </p>
        {trace === undefined ? null : <Trace id={trace} />}
      </div>
      {children}
    </OneSheet>
  )
}
