import { cn } from '../../lib/utils';
export const rootClass = (className?: string) => cn('flex items-center gap-2 px-3 py-2', className);
export const glyphClass = 'text-muted-foreground shrink-0';
export const labelsClass = (compact: boolean) =>
  cn(
    'inline-grid overflow-hidden',
    compact
      ? 'text-[length:var(--fs-body-compact,12px)] leading-[var(--lh-body-compact,18px)]'
      : 'text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)]',
  );
export const labelStyle = { fontVariationSettings: "'wght' 400, 'opsz' 14" };
export const shimmer = 'shimmer-text';
export const reserveClass = 'col-start-1 row-start-1 invisible shimmer-text';
export const wordClass = 'col-start-1 row-start-1 shimmer-text';
