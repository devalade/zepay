import { cn } from '../../lib/utils';
import { shapeClass } from '../shape';
export const tile = 'relative shrink-0 cursor-default group/tile';
export const tileRemove = (touch: boolean) =>
  cn(
    'absolute top-1 right-1 w-5 h-5 rounded-full bg-neutral-900 text-white transition-opacity duration-80 flex items-center justify-center cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
    'before:absolute before:-inset-1.5',
    touch
      ? 'opacity-100'
      : 'pointer-events-none opacity-0 group-hover/tile:pointer-events-auto group-hover/tile:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100',
  );
export const queued = (compactStep: boolean) =>
  cn(
    'group/qrow flex items-center gap-2 rounded-lg bg-muted',
    compactStep
      ? 'h-7 px-2 text-[length:var(--fs-body-compact,12px)] leading-[var(--lh-body-compact,18px)]'
      : 'h-8 px-2.5 text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)]',
    'text-foreground select-none outline-none',
    'cursor-grab active:cursor-grabbing',
    'focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
  );
export const queuedFiles = cn(
  'flex shrink-0 items-center gap-0.5 text-muted-foreground',
  '[&_svg]:size-3.5',
);
export const queuedLabel = 'min-w-0 flex-1 truncate [text-box:trim-both_cap_alphabetic] py-1 -my-1';
export const queuedRemove = (touch: boolean) =>
  cn(
    'relative shrink-0 flex h-5 w-5 items-center justify-center rounded-full',
    'text-muted-foreground hover:text-foreground hover:bg-hover',
    'before:absolute before:-inset-1.5',
    touch ? 'opacity-100' : 'opacity-0 group-hover/qrow:opacity-100 focus-visible:opacity-100',
    'transition-opacity duration-80 cursor-pointer outline-none',
    'focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
  );
export const suggestion = (compactStep: boolean, active: boolean) =>
  cn(
    'relative flex cursor-pointer items-center gap-2',
    compactStep
      ? 'h-7 px-2 text-[length:var(--fs-subtitle-compact,13px)] leading-[var(--lh-subtitle-compact,18px)]'
      : 'h-8 px-2.5 text-[length:var(--fs-subtitle,14px)] leading-[var(--lh-subtitle,20px)]',
    'text-muted-foreground transition-colors duration-80',
    active && 'text-foreground',
  );
export const suggestionHint = cn(
  'shrink-0 text-muted-foreground transition-opacity duration-80',
  '[&_svg]:size-[13px]',
);
export const suggestionEnter = (active: boolean) =>
  cn(
    cn('shrink-0 transition-opacity duration-80', active ? 'opacity-100' : 'opacity-0'),
    '[&_svg]:size-[13px]',
  );
export const region = 'overflow-hidden';
export const files = 'flex flex-wrap gap-2 pb-1';
export const queue = 'flex flex-col gap-1 pb-1';
export const fieldWrap = 'relative';
export const field = (compactStep: boolean) =>
  cn(
    'w-full resize-none rounded-none bg-transparent outline-none',
    'text-foreground placeholder:text-muted-foreground',
    compactStep
      ? 'text-[length:var(--fs-subtitle-compact,13px)] leading-[var(--lh-subtitle-compact,18px)] px-1.5 py-1.5'
      : 'text-[length:var(--fs-subtitle,14px)] leading-[var(--lh-subtitle,20px)] px-2 py-2',
    'pointer-coarse:text-[16px]',
  );
export const ghost = (compactStep: boolean) =>
  cn(
    'pointer-events-none absolute inset-0 overflow-hidden text-muted-foreground',
    compactStep
      ? 'text-[length:var(--fs-subtitle-compact,13px)] leading-[var(--lh-subtitle-compact,18px)] px-1.5 py-1.5'
      : 'text-[length:var(--fs-subtitle,14px)] leading-[var(--lh-subtitle,20px)] px-2 py-2',
    'pointer-coarse:text-[16px]',
  );
export const ghostLine = 'flex max-w-full items-center gap-1.5';
export const ghostText = 'min-w-0 truncate';
export const ghostKbd = '-translate-y-px';
export const footer = (compactStep: boolean) =>
  cn(
    'flex items-center justify-between',
    compactStep
      ? 'gap-1.5 [&_button]:h-6 [&_button.w-7]:w-6 [&_button]:text-[length:var(--fs-caption-compact,11px)] [&_button]:leading-[var(--lh-caption-compact,14px)]'
      : 'gap-2',
  );
export const slotLeft = 'flex items-center gap-1.5 min-w-0';
export const slotRight = 'flex items-center gap-1.5 shrink-0';
export const sendGlyph = 'flex items-center justify-center leading-none';
export const stop = 'h-3 w-3 rounded-[3px] bg-current';
export const arrow = (compactStep: boolean) =>
  cn('block', compactStep ? '!h-[15px] !w-[15px]' : '!h-[19px] !w-[19px]');
export const suggestionsRegion = '-mx-2 -mt-1 overflow-hidden';
export const suggestions = 'relative mt-2 flex flex-col border-t border-border/60 px-1.5 pt-1.5';
export const root = (
  radius: string | undefined,
  clickToFocus: boolean,
  disabled: boolean,
  className?: string,
) =>
  cn(
    'flex flex-col gap-1 p-2 transition-[box-shadow,color] duration-80',
    'bg-surface-2 shadow-surface-2',
    shapeClass(radius, 'rounded-xl', 'rounded-3xl'),
    clickToFocus && !disabled && 'cursor-text',
    disabled && 'opacity-50 pointer-events-none',
    className,
  );
export const x = (size: number) =>
  cn('flex [&_svg]:stroke-[2.5]', size === 12 ? '[&_svg]:size-3' : '[&_svg]:size-[13px]');
export const touch = () => typeof matchMedia !== 'undefined' && matchMedia('(hover: none)').matches;
