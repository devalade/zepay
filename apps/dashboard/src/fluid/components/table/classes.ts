import { cn } from '../../lib/utils';
export const root = 'group/table relative block [&>[data-slot=fluid-hover-highlight]]:z-[1]';
export const element = (className?: string) =>
  cn(
    'w-full border-separate border-spacing-0 [--table-cell-py:--spacing(2)] group-data-[size=compact]/table:[--table-cell-py:5px] text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)] group-data-[size=compact]/table:text-[length:var(--fs-body-compact,12px)] group-data-[size=compact]/table:leading-[var(--lh-body-compact,18px)]',
    className,
  );
export const row = (className?: string) =>
  cn(
    'group/row relative z-10 *:border-b *:transition-[border-color] *:duration-80',
    'group-data-snap-rules/table:*:duration-0',
    '*:border-accent/40 data-[table-hide-border]:*:border-transparent data-[under-highlight]:*:border-transparent data-[under-highlight]:*:duration-0',
    '[font-variation-settings:"wght"_550,"opsz"_18] data-[fluid-hover-index]:[font-variation-settings:"wght"_400,"opsz"_14]',
    className,
  );
export const head = (className?: string) =>
  cn(
    'text-left text-foreground font-[inherit] py-(--table-cell-py) px-3 group-data-[size=compact]/table:px-2.5',
    className,
  );
export const cell = (className?: string) =>
  cn(
    'text-muted-foreground transition-colors duration-80 group-[.is-active]/row:text-foreground py-(--table-cell-py) px-3 group-data-[size=compact]/table:px-2.5',
    className,
  );
export const emptyCell = 'p-0';
export const empty =
  'sticky left-0 flex w-(--table-view-w,100%) min-h-[calc(var(--table-empty-rows)*(1lh+2*var(--table-cell-py)+1px))] flex-col items-center justify-center gap-1 px-3 py-4 text-center';
export const emptyTitle = 'text-foreground [font-variation-settings:"wght"_550,"opsz"_18]';
export const emptyDescription = 'text-muted-foreground';
export const emptyAction = 'mt-2';
export const markerCarrier = 'absolute left-0 top-0 z-[1] opacity-0 pointer-events-none';
export const headHighlight =
  'absolute pointer-events-none z-[1] bg-hover transition-[background-color] duration-80 will-change-transform data-[pressed]:bg-active';
