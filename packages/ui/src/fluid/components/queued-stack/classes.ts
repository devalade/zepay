import { cn } from '../../lib/utils';
import { shapeClass } from '../shape';
export const root = 'group/queue absolute inset-x-0 z-10';
export const inner = 'absolute inset-0';
export const gutter =
  'absolute bottom-0 left-0 flex items-center justify-end gap-1 pr-1 text-muted-foreground group-data-[touch]/queue:group-data-[expanded]/queue:hidden';
export const collapse = (radius?: string) =>
  cn(
    'absolute bottom-0 left-0 hidden items-center justify-center text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)] group-data-[touch]/queue:group-data-[expanded]/queue:flex',
    shapeClass(radius),
  );
export const count =
  'pointer-events-none text-[length:var(--fs-micro-compact,10px)] leading-none tabular-nums text-muted-foreground';
export const card = (compact: boolean, files: boolean, radius?: string) =>
  cn(
    'group/qm absolute bottom-0 left-10 right-10 flex select-none items-center bg-[color-mix(in_oklab,var(--accent),var(--background)_68%)]',
    compact
      ? cn('gap-1.5', files ? 'pl-1.5' : 'pl-3', 'pr-1')
      : cn('gap-2', files ? 'pl-2' : 'pl-3.5', 'pr-1.5'),
    compact
      ? 'text-[length:var(--fs-subtitle-compact,13px)] leading-[var(--lh-subtitle-compact,18px)]'
      : 'text-[length:var(--fs-subtitle,14px)] leading-[var(--lh-subtitle,20px)]',
    'text-muted-foreground shadow-surface-3 active:cursor-grabbing',
    shapeClass(radius),
  );
export const files = 'pointer-events-none flex shrink-0 items-center gap-1';
export const more = (compact: boolean) =>
  cn(
    'flex',
    compact ? 'h-6 w-6' : 'h-7 w-7',
    'items-center justify-center bg-background/40 text-[length:var(--fs-micro,11px)] leading-[var(--lh-micro,14px)] tabular-nums text-foreground',
  );
export const label = 'pointer-events-none min-w-0 flex-1 truncate';
export const actions =
  'shrink-0 items-center gap-1 hidden group-hover/qm:flex group-data-[touch]/queue:flex';
export const action = (radius?: string) =>
  cn(
    'flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center',
    shapeClass(radius),
    'text-muted-foreground outline-none hover:bg-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
  );
export const glyph = (px: number, stroke: number) =>
  cn(
    'flex',
    px === 18 ? '[&_svg]:size-[18px]' : px === 16 ? '[&_svg]:size-4' : '[&_svg]:size-3.5',
    stroke === 2.5 ? '[&_svg]:stroke-[2.5]' : '[&_svg]:stroke-2',
  );
