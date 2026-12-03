import { cn } from '../../lib/utils';
export const answerClass = (size?: 'compact' | 'default') =>
  cn(
    'flex h-7 items-center gap-1.5 text-foreground',
    size === 'compact'
      ? 'text-[length:var(--fs-body-compact,12px)] leading-[var(--lh-body-compact,18px)]'
      : 'text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)]',
  );
