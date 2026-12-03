import { cn } from '../../lib/utils';
import { shapeClass } from '../shape';
import type { Appearance } from './types';
export const chips = 'relative flex flex-wrap items-center gap-1 [&[hidden]]:hidden';
export const chip = (props: Appearance) =>
  cn(
    'group/chip relative inline-flex max-w-full items-center overflow-hidden border border-border p-0.5 text-muted-foreground transition-colors duration-80',
    'data-typing:border-foreground/40',
    props.size === 'compact'
      ? 'h-7 text-[length:var(--fs-body-compact,12px)] leading-[var(--lh-body-compact,18px)]'
      : 'h-9 text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)]',
    shapeClass(props.radius),
    '[&_[data-dropdown]]:contents [&_[data-slot=input-number]]:contents [&_[data-slot=input-steps]]:hidden',
    '[&_[data-slot=input]]:w-auto [&_[data-slot=input]]:h-full [&_[data-slot=input]]:min-w-6 [&_[data-slot=input]]:max-w-48 [&_[data-slot=input]]:[field-sizing:content] [&_[data-slot=input]]:border-0 [&_[data-slot=input]]:rounded-none [&_[data-slot=input]]:p-0 [&_[data-slot=input]]:bg-transparent [&_[data-slot=input]]:shadow-none [&_[data-slot=input]]:outline-none [&_[data-slot=input]]:text-foreground [&_input[type=number]]:min-w-4 [&_input[type=number]]:max-w-24',
  );
export const content = 'inline-flex h-full w-max shrink-0 items-center';
export const label = (size?: string) =>
  cn(
    'relative z-[1] shrink-0 whitespace-nowrap text-foreground',
    size === 'compact' ? 'pl-1.5' : 'pl-2',
  );
const innerRadius =
  'rounded-[5px] group-data-[radius=pill]/chip:rounded-[17px] group-data-[radius=sharp]/chip:rounded-none';
export const segment = cn(
  'relative z-[1] inline-flex h-full min-w-0 items-center gap-1 outline-none',
  'px-1',
  'focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
  'transition-[background-color] duration-80 aria-expanded:bg-active',
  innerRadius,
);
export const remove = (size?: string) =>
  cn(
    'relative z-[1] inline-flex h-full shrink-0 cursor-pointer items-center justify-center text-muted-foreground outline-none hover:text-foreground',
    'focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
    size === 'compact' ? 'w-6 [&_svg]:size-3.5' : 'w-7 [&_svg]:size-4',
    innerRadius,
  );
export const word = 'relative z-[1] shrink-0 whitespace-nowrap pl-1';
export const connector = 'text-muted-foreground';
export const values = cn(
  segment,
  'max-w-56 cursor-pointer gap-1.5 text-foreground data-[empty=true]:text-muted-foreground',
);
export const valueText = 'min-w-0 truncate';
export const dots = 'flex shrink-0 items-center -space-x-0.5 empty:hidden';
export const dot = 'size-[7px] shrink-0 rounded-full';
