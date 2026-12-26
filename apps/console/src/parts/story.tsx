import { cn } from "cn"
import type { Step, Tone } from "#domain/payment.ts"
import { whenOf } from "#domain/when.ts"

const dots = {
  good: "bg-primary",
  bad: "bg-destructive",
  you: "bg-warning",
  wait: "bg-warning",
  quiet: "bg-faint"
} as const satisfies Record<Tone, string>

/** What happened, oldest first. */
export const Story = ({ steps }: { readonly steps: ReadonlyArray<Step> }) => (
  <ol className="mt-7">
    {steps.map((step) => (
      <li key={step.id} className="group relative pb-5 pl-6 last:pb-0">
        <span aria-hidden="true" className="absolute top-2.5 left-1 h-full w-px bg-input group-last:hidden" />
        <span aria-hidden="true" className={cn("absolute top-[5.5px] left-0 size-[9px] rounded-full ring-4 ring-background", dots[step.tone])} />
        <h3 className="text-[14px] leading-5 font-medium">{step.title}</h3>
        {step.note === undefined ? null : <p className="mt-0.5 text-[13px] text-pretty break-words text-muted-foreground">{step.note}</p>}
        <time className="mt-0.5 block text-[12px] text-small">{whenOf(step.at)}</time>
      </li>
    ))}
  </ol>
)
