import { cn } from '../../lib/utils';
import { shapeClass } from '../shape';
type Row = {
  layout?: string;
  chipPosition?: string;
  multiSelect?: boolean;
  freeTextMultiline?: boolean;
};
const bodyText = (compact: boolean) =>
  compact
    ? 'text-[length:var(--fs-body-compact,12px)] leading-[var(--lh-body-compact,18px)]'
    : 'text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)]';
const caption = (compact: boolean) =>
  compact
    ? 'text-[length:var(--fs-caption-compact,11px)] leading-[var(--lh-caption-compact,14px)]'
    : 'text-[length:var(--fs-caption,12px)] leading-[var(--lh-caption,16px)]';
export const root = (radius?: string, className?: string) =>
  cn(
    'relative w-full max-w-[520px] overflow-hidden bg-card border border-border',
    shapeClass(radius, 'rounded-xl', 'rounded-3xl'),
    className,
  );
export const header = (compact: boolean) =>
  cn(
    'flex items-center text-muted-foreground',
    compact
      ? 'px-3.5 sm:px-4 pt-2.5 sm:pt-3 pb-1.5 text-[length:var(--fs-caption-compact,11px)] leading-[var(--lh-caption-compact,14px)]'
      : 'px-4 sm:px-5 pt-3.5 sm:pt-4 pb-2 text-[length:var(--fs-caption,12px)] leading-[var(--lh-caption,16px)]',
  );
export const body = (compact: boolean, showFooter: boolean | undefined) =>
  cn(
    compact ? 'px-3.5 sm:px-4' : 'px-4 sm:px-5',
    showFooter ? 'pb-1' : compact ? 'pb-2 sm:pb-2.5' : 'pb-2.5 sm:pb-3',
  );
export const title =
  'text-[length:var(--fs-title,16px)] leading-[var(--lh-title,22px)] text-foreground';
export const options = 'relative flex flex-col gap-0.5 -mx-3';
export const label = 'inline-grid';
export const optionTitle =
  'col-start-1 row-start-1 text-foreground transition-[color,font-variation-settings] duration-80';
export const description = (compact: boolean) => cn(caption(compact), 'text-muted-foreground');
export const freeField = (compact: boolean, q: Row, text: string, radius?: string) =>
  cn(
    'relative mt-1 cursor-text transition-colors',
    compact ? '-mx-2.5 py-2' : '-mx-3 py-2.5',
    compact ? 'px-2.5' : 'px-3',
    q.freeTextMultiline !== false ? 'min-h-[76px]' : compact ? 'min-h-8' : 'min-h-10',
    shapeClass(radius),
    text.length > 0
      ? 'bg-active'
      : 'hover:bg-hover focus-within:bg-card focus-within:ring-1 focus-within:ring-inset focus-within:ring-border',
  );
export const textarea = (compact: boolean) =>
  cn(
    'block w-full bg-transparent border-0 p-0 m-0 outline-none resize-none overflow-hidden text-foreground placeholder:text-muted-foreground',
    cn(bodyText(compact), 'pointer-coarse:text-[16px]'),
    'pointer-coarse:py-px pointer-coarse:-my-px',
  );
export const chipSlot = (compact: boolean, q: Row) =>
  cn(
    'shrink-0 relative inline-flex items-center justify-center',
    compact ? 'w-6 h-6' : 'w-7 h-7',
    q.layout === 'stacked' && (q.layout === 'stacked' ? '-mt-[1px]' : '-mt-[5px]'),
  );
export const option = (compact: boolean, q: Row, radius?: string) =>
  cn(
    cn(
      'relative z-10 flex cursor-pointer select-none outline-none',
      q.chipPosition === 'left' ? 'gap-2' : 'gap-3',
      q.layout === 'stacked' ? 'items-start' : 'items-center',
      q.layout === 'stacked'
        ? compact
          ? 'min-h-12 py-1.5'
          : 'min-h-14 py-2'
        : compact
          ? 'min-h-8 py-1'
          : 'min-h-10 py-1.5',
      q.chipPosition === 'left' ? (q.multiSelect ? 'pl-1.5 pr-3' : 'pl-1.5 pr-1.5') : 'pl-3 pr-1.5',
      shapeClass(radius),
    ),
    'group/option aria-checked:bg-active data-[joins-next]:rounded-b-none focus-visible:outline-1 focus-visible:outline-[color:var(--focus-ring,#6B97FF)]',
  );
export const optionBody = (compact: boolean, q: Row) =>
  cn(
    'min-w-0 flex-1',
    bodyText(compact),
    q.layout === 'stacked' ? 'flex flex-col gap-0.5' : 'inline-flex items-center gap-0',
  );
export const other = (compact: boolean, q: Row, radius?: string) =>
  cn(
    cn(
      'relative z-10 flex cursor-pointer select-none outline-none',
      q.chipPosition === 'left' ? 'gap-2' : 'gap-3',
      q.layout === 'stacked' ? 'items-start' : 'items-center',
      q.layout === 'stacked'
        ? compact
          ? 'min-h-12 py-1.5'
          : 'min-h-14 py-2'
        : compact
          ? 'min-h-8 py-1'
          : 'min-h-10 py-1.5',
      q.chipPosition === 'left' ? (q.multiSelect ? 'pl-1.5 pr-3' : 'pl-1.5 pr-1.5') : 'pl-3 pr-1.5',
      shapeClass(radius),
    ),
    'group/option cursor-text data-[filled=true]:bg-active data-[filled=false]:hover:bg-hover data-[filled=false]:focus-within:bg-card data-[filled=false]:focus-within:ring-1 data-[filled=false]:focus-within:ring-inset data-[filled=false]:focus-within:ring-border',
  );
export const error =
  'min-w-0 px-2 sm:px-3 text-left text-[length:var(--fs-caption,12px)] leading-[var(--lh-caption,16px)] text-destructive';
export const submitLabel = 'inline-flex items-center gap-1.5';
export const submitShortcut = 'hidden sm:contents';
export const footerLeft = 'relative flex flex-1 min-w-0 items-center gap-2';
export const morph = 'overflow-hidden';
export const chip = (compact: boolean, multi: boolean, radius?: string) =>
  cn(
    'absolute inline-flex items-center justify-center text-[length:var(--fs-micro,11px)] leading-[var(--lh-micro,14px)] transition-[opacity,font-variation-settings] duration-80',
    compact ? 'w-[18px] h-[18px]' : 'w-5 h-5',
    multi && shapeClass(radius),
    multi
      ? 'border border-border text-muted-foreground group-aria-checked/option:bg-foreground group-aria-checked/option:text-background group-data-[filled=true]/option:bg-foreground group-data-[filled=true]/option:text-background'
      : 'text-muted-foreground group-aria-checked/option:text-foreground',
  );
export const arrow = (radius?: string) =>
  cn(
    'absolute inset-0 inline-flex items-center justify-center bg-foreground text-background',
    shapeClass(radius),
    'opacity-0 scale-[0.6] transition-[opacity,scale] duration-80 group-data-[fluid-hover-active]/option:opacity-100 group-data-[fluid-hover-active]/option:scale-100 group-focus-visible/option:opacity-100 group-focus-visible/option:scale-100 [&_svg]:size-3.5',
  );
export const otherSubmit = (radius?: string) =>
  cn(
    'relative shrink-0 inline-flex h-7 w-7 items-center justify-center bg-foreground text-background cursor-pointer',
    shapeClass(radius),
    '[&_svg]:size-3.5',
  );
export const footer = (compact: boolean) =>
  cn('pt-1', compact ? 'px-3.5 sm:px-4 pb-1.5' : 'px-4 sm:px-5 pb-2');
export const footerRow = 'flex items-center justify-between gap-2 -mx-2 sm:-mx-3';
export const skipArrow = 'hidden sm:contents';

export const footerButton = (back: boolean) => (back ? 'pl-3 sm:pl-2' : 'pr-3 sm:pr-2');
