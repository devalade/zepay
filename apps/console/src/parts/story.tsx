import { Timeline, TimelineContent, TimelineDate, TimelineHeader, TimelineIndicator, TimelineItem, TimelineSeparator, TimelineTitle } from "@zepay/kit/ui/timeline"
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
  <Timeline defaultValue={steps.length} className="mt-7">
    {steps.map((step, index) => (
      <TimelineItem key={step.id} step={index + 1} className="group-data-[orientation=vertical]/timeline:not-last:pb-5">
        <TimelineHeader>
          <TimelineSeparator className="bg-border!" />
          <TimelineIndicator className={cn("top-1.5! -left-5! size-[9px]! border-none", dots[step.tone])} />
          <TimelineTitle className="text-[14px]">{step.title}</TimelineTitle>
        </TimelineHeader>
        {step.note === undefined ? null : <TimelineContent className="text-[13px] text-pretty break-words">{step.note}</TimelineContent>}
        <TimelineDate className="mt-0.5 mb-0 text-[12px] text-small">{whenOf(step.at)}</TimelineDate>
      </TimelineItem>
    ))}
  </Timeline>
)
