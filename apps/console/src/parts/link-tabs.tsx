import type { ReactNode } from "react"

/** Links between the pages of one section. They sit above the page's sentence. */
export const LinkTabs = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <nav aria-label={label} className="flex shrink-0 gap-5 overflow-x-auto border-b px-5 text-[13px] [scrollbar-width:none] md:px-8">
    {children}
  </nav>
)

export const linkTab =
  "flex h-11 shrink-0 items-center border-b-2 border-transparent font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:rounded focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50 aria-[current=page]:border-primary aria-[current=page]:text-foreground"
