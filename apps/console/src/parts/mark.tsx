import { cn } from "cn"

/** The mark's own shapes, 32 across, for a drawing that holds it. */
export const MarkShape = () => (
  <>
    <rect width="32" height="32" rx="8" className="fill-primary" />
    <path d="M10 11h12l-8 10h8" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="stroke-primary-foreground" />
  </>
)

/** Zepay's own mark. */
export const Mark = ({ className }: { readonly className?: string }) => (
  <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("size-7", className)}>
    <MarkShape />
  </svg>
)
