import { cn } from '../../lib/utils';
import { shimmer } from '../thinking-indicator/classes';
export const root = 'group/thinking w-80 max-w-full';
const body =
  'text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)] group-data-[size=compact]/thinking:text-[length:var(--fs-body-compact,12px)] group-data-[size=compact]/thinking:leading-[var(--lh-body-compact,18px)]';
const caption =
  'text-[length:var(--fs-caption,12px)] leading-[var(--lh-caption,16px)] group-data-[size=compact]/thinking:text-[length:var(--fs-caption-compact,11px)] group-data-[size=compact]/thinking:leading-[var(--lh-caption-compact,14px)]';
export const item =
  'rounded-lg group-data-[radius=sharp]/thinking:rounded-[1px] group-data-[radius=pill]/thinking:rounded-[20px]';
export const triggerWrap = 'relative w-fit';
export const triggerHighlight = cn(
  'absolute inset-0',
  item,
  'bg-hover pointer-events-none opacity-0',
);
export const trigger = cn(
  'group/thinking-trigger relative z-10 flex items-center gap-2.5',
  item,
  'px-3 py-2 group-data-[size=compact]/thinking:px-2.5 group-data-[size=compact]/thinking:py-1.5 cursor-pointer outline-none select-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
);
export const triggerLabel = cn('inline-grid text-left', body);
export const triggerReserve =
  "col-start-1 row-start-1 invisible [font-variation-settings:'wght'_550,'opsz'_18]";
export const triggerText = (running?: boolean) =>
  cn(
    'col-start-1 row-start-1 transition-[color,font-variation-settings] duration-80 text-muted-foreground group-hover/thinking-trigger:text-foreground group-data-[open=true]/thinking-trigger:text-foreground',
    "group-data-[open=true]/thinking-trigger:[font-variation-settings:'wght'_550,'opsz'_18]",
    running && shimmer,
  );
export const triggerMeta = cn('shrink-0 tabular-nums text-muted-foreground', body);
export const chevron =
  'shrink-0 inline-flex items-center justify-center text-muted-foreground [&_svg]:size-4 group-data-[size=compact]/thinking:[&_svg]:size-3.5 group-hover/thinking-trigger:text-foreground group-data-[open=true]/thinking-trigger:text-foreground group-hover/thinking-trigger:[&_svg]:stroke-2 group-data-[open=true]/thinking-trigger:[&_svg]:stroke-2';
export const panel = 'group/disclosure';
export const panelClip = 'overflow-hidden group-data-[open=false]/disclosure:h-0';
export const panelInner = cn('px-3 pb-3 pt-1 text-muted-foreground', body);
export const content = 'flex flex-col';
export const step = 'relative z-10 overflow-hidden';
export const stepRow = cn('flex gap-2.5 px-2 py-1.5', item);
export const stepIconColumn = 'flex flex-col items-center shrink-0 w-[14px]';
export const stepIcon = (status?: string) =>
  cn(
    'pt-0.5 [&_svg]:size-3.5 group-data-[size=compact]/thinking:[&_svg]:size-3',
    status === 'error'
      ? 'text-destructive'
      : status === 'upcoming'
        ? 'text-muted-foreground opacity-60'
        : 'text-muted-foreground',
  );
export const dot = 'w-[14px] h-[14px] flex items-center justify-center';
export const dotInner = 'w-1.5 h-1.5 rounded-full bg-muted-foreground/60';
export const connector = 'flex-1 w-px bg-border/60 mt-1';
export const stepCopy = 'flex-1 flex flex-col gap-1 min-w-0';
export const stepHeading = 'flex items-baseline gap-2';
export const stepLabel = (status?: string, link?: string) =>
  cn(
    body,
    status === 'error'
      ? 'text-destructive'
      : status === 'upcoming'
        ? 'text-muted-foreground'
        : 'text-foreground',
    status === 'active' && shimmer,
    status === 'upcoming'
      ? "[font-variation-settings:'wght'_400,'opsz'_14]"
      : "[font-variation-settings:'wght'_550,'opsz'_18]",
    link
      ? 'min-w-0 rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]'
      : 'min-w-0',
  );
export const stepMeta = cn(body, 'shrink-0 tabular-nums text-muted-foreground');
export const stepDescription = cn(body, 'text-muted-foreground');
export const details =
  'mt-1 -ml-3 [&_[data-slot=thinking-trigger]]:py-1 [&_[data-slot=thinking-trigger]]:px-3 [&_[data-slot=thinking-trigger]]:gap-1.5';
export const detailLines = 'flex flex-col gap-0.5 pt-0.5';
export const detailLine = cn('text-muted-foreground', caption);
export const sources = 'flex flex-wrap gap-1.5 mt-1';
export const source = 'inline-block';
export const image = 'mt-1.5';
export const photo =
  'w-full max-w-[200px] object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10 rounded-xl group-data-[radius=sharp]/thinking:rounded-[1px] group-data-[radius=pill]/thinking:rounded-3xl';
export const imageCaption = cn(caption, 'text-muted-foreground mt-1 block');
