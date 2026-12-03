import { cn } from '../../lib/utils';
import { shapeClass } from '../shape';

type MessageStyle = {
  readonly className?: string;
  readonly from: 'user' | 'assistant';
  readonly size?: 'default' | 'compact';
  readonly radius?: 'rounded' | 'pill' | 'sharp';
};
export const root = ({ from, className }: MessageStyle) =>
  cn(
    'group flex max-w-[80%] flex-col gap-1.5',
    from === 'user' ? 'items-end self-end' : 'items-start self-start',
    className,
  );
export const files = ({ from }: MessageStyle) =>
  cn('flex flex-wrap gap-1.5', from === 'user' ? 'justify-end' : 'justify-start');
export const bubble = ({ from, size, radius }: MessageStyle) =>
  cn(
    'whitespace-pre-wrap break-words',
    size === 'compact' ? 'py-1.5' : 'py-2',
    size === 'compact'
      ? 'text-[length:var(--fs-subtitle-compact,13px)] leading-[var(--lh-subtitle-compact,18px)]'
      : 'text-[length:var(--fs-subtitle,14px)] leading-[var(--lh-subtitle,20px)]',
    from === 'user'
      ? cn(
          shapeClass(radius, 'rounded-lg', 'rounded-[20px]'),
          size === 'compact' ? 'px-3' : 'px-3.5',
          'text-pretty bg-[color-mix(in_oklab,var(--accent),var(--background)_45%)] text-foreground',
        )
      : 'text-foreground',
  );
export const hoverClasses =
  'opacity-0 pointer-events-none transition-opacity duration-150 group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto';
export const meta = ({ size }: MessageStyle) =>
  cn(
    'flex items-center gap-2 px-1 text-muted-foreground select-none',
    size === 'compact'
      ? 'text-[length:var(--fs-caption-compact,11px)] leading-[var(--lh-caption-compact,14px)]'
      : 'text-[length:var(--fs-caption,12px)] leading-[var(--lh-caption,16px)]',
    hoverClasses,
  );
export const time = 'tabular-nums';
export const actions = 'flex items-center gap-0.5';
