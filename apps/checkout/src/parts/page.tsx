import type { ReactNode } from "react"

const Foot = () => (
  <footer className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
    <svg viewBox="0 0 32 32" aria-hidden="true" className="size-4">
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <path d="M10 11h12l-8 10h8" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="stroke-primary-foreground" />
    </svg>
    Powered by Zepay
  </footer>
)

/** What is bought on the grey frame, how it is paid on one white sheet. A phone stacks them. */
export const TwoSides = ({ order, children }: { readonly order: ReactNode; readonly children: ReactNode }) => (
  <div className="flex min-h-dvh flex-col md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:p-2">
    <div className="px-5 pt-6 pb-6 md:flex md:justify-end md:px-12 md:pt-[12vh] md:pb-10">
      <div className="flex w-full flex-col gap-6 md:max-w-[420px]">
        {order}
        <div className="mt-auto hidden md:block">
          <Foot />
        </div>
      </div>
    </div>
    <main className="flex-1 rounded-t-2xl bg-background px-5 pt-6 pb-10 shadow-sheet md:rounded-2xl md:px-12 md:pt-[12vh]">
      <div className="space-y-8 md:max-w-[420px]">
        {children}
        <div className="md:hidden">
          <Foot />
        </div>
      </div>
    </main>
  </div>
)

/** One thing to read or do, with nothing to buy beside it. */
export const OneSheet = ({ children }: { readonly children: ReactNode }) => (
  <main className="grid min-h-dvh content-center justify-items-center gap-5 p-5">
    <div className="w-full max-w-[420px] rounded-2xl bg-background p-7 shadow-sheet md:p-9">{children}</div>
    <Foot />
  </main>
)

export interface TitleProps {
  readonly lead: ReactNode
  readonly rest?: ReactNode
  /** Beside an order, whose product is the page's own title. */
  readonly inside?: boolean
}

export const Title = ({ lead, rest, inside = false }: TitleProps) => {
  const Heading = inside ? "h2" : "h1"
  return (
    <Heading className="font-display text-[26px] leading-[1.15] font-medium tracking-[-0.025em] text-balance break-words md:text-[30px]">
      <span className="block">{lead}</span>
      {rest === undefined ? null : <span className="block text-faint">{rest}</span>}
    </Heading>
  )
}
