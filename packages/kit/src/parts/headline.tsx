import type { ReactNode } from "react"

export interface HeadlineProps {
  /** The fact this page is about. */
  readonly lead: ReactNode
  /** The next thing to know. */
  readonly rest?: ReactNode
  readonly children?: ReactNode
}

export const Headline = ({ lead, rest, children }: HeadlineProps) => (
  <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 px-5 pt-6 pb-5 md:px-8 md:pt-8">
    <h1 className="min-w-0 font-display text-[26px] leading-[1.15] font-medium tracking-[-0.025em] text-balance md:text-[32px]">
      <span className="block">{lead}</span>
      {rest === undefined ? null : <span className="block text-faint">{rest}</span>}
    </h1>
    {children}
  </header>
)
