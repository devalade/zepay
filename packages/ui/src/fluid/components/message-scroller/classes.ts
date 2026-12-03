import { cn } from '../../lib/utils';
export const root = 'relative flex min-h-0 flex-col';
export const viewport =
  'relative min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none [overflow-anchor:none] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[color:var(--focus-ring,#6B97FF)]';
export const column = 'flex flex-col';
export const spacer = 'shrink-0';
export const position = 'pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center';
export const button = (compact: boolean, className?: string) =>
  cn(
    'pointer-events-auto grid cursor-pointer place-items-center rounded-full border border-border bg-background text-muted-foreground shadow-sm outline-none transition-[color,background-color,scale] duration-80 hover:bg-hover hover:text-foreground active:scale-[0.96] focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
    compact ? 'size-7' : 'size-9',
    className,
  );
export { cn };
