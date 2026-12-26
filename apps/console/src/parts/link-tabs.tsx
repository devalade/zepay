import type { ReactNode } from "react"

/** A row of links between the pages of one section, drawn like tabs. */
export const LinkTabs = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <nav
    aria-label={label}
    className="mx-5 mb-4 flex w-fit max-w-[calc(100%-2.5rem)] shrink-0 gap-0.5 overflow-x-auto rounded-lg bg-muted p-[3px] text-[13px] [scrollbar-width:none] md:mx-8"
  >
    {children}
  </nav>
)

export const linkTab =
  "flex h-[30px] shrink-0 items-center rounded-md px-2.5 font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:bg-background aria-[current=page]:text-foreground aria-[current=page]:shadow-selected"
