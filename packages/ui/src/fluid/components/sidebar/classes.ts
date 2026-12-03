export const chevron =
  'transition-[rotate] duration-80 ease-[cubic-bezier(.23,1,.32,1)] data-[open=true]:rotate-90 [&_svg]:size-[var(--glyph-size,16px)] [&_svg]:stroke-[1.5] [&_svg]:shrink-0 motion-reduce:transition-none';
export const glyph =
  'text-muted-foreground [&_svg]:size-[var(--glyph-size,16px)] [&_svg]:stroke-[1.5]';
export const rowIcon =
  'text-muted-foreground [&_svg]:size-(--icon-size) [&_svg]:stroke-[1.5] [&_svg]:transition-[stroke-width] [&_svg]:duration-80 data-[lit=true]:text-foreground [[data-fluid-hover-active]>&]:text-foreground data-[lit=true]:[&_svg]:stroke-2 [[data-fluid-hover-active]>&]:[&_svg]:stroke-2';
export const calloutMedia = '[&_svg]:text-muted-foreground [&_svg]:size-4 [&_svg]:stroke-[1.5]';
export const dropdown =
  'peer-hover/menu-button:[&>[data-show-on-hover]]:opacity-100 peer-focus-visible/menu-button:[&>[data-show-on-hover]]:opacity-100 [&>[data-show-on-hover][aria-expanded=true]]:opacity-100';
export const cursor =
  'transition-transform duration-240 ease-[cubic-bezier(.34,1.2,.64,1)] motion-reduce:transition-none';
export const compareGlyph = '[&_svg]:size-(--size) [&_svg]:stroke-[1.5]';
export const peek =
  '-translate-x-[108%] transition-transform duration-120 ease-out data-[engaged=true]:translate-x-0 data-[engaged=true]:duration-160 data-[engaged=true]:ease-[cubic-bezier(.23,1,.32,1)] motion-reduce:transition-none';
export const tip =
  'starting:opacity-0 starting:-translate-x-1 transition-[opacity,translate] delay-500 duration-80 ease-[cubic-bezier(.23,1,.32,1)] motion-reduce:transition-none';
export const triggerGlyph = '[&_svg]:size-[var(--glyph-size,16px)]';
export const provider =
  'max-md:data-[demo-narrow=shell]:[--sidebar-width:11rem]! max-md:data-[demo-narrow=rail]:[--sidebar-width:100%]! max-md:data-[demo-narrow=rail]:[&>[data-slot=sidebar-inset]]:hidden max-md:data-[demo-narrow]:[&>[data-slot=sidebar]:not([data-state=collapsed])]:w-(--sidebar-width)! max-md:data-[demo-narrow]:[&>[data-slot=sidebar]:not([data-state=collapsed])>div[style*=width]]:w-(--sidebar-width)!';
export const labelHover = '[[data-fluid-hover-active]_&]:text-foreground';
export const dotHover =
  '[[data-fluid-hover-active]_&]:data-[dot=filled]:bg-foreground/60 [[data-fluid-hover-active]_&]:data-[dot=ring]:border-foreground/60';
export const menuHover =
  '[:root:not([data-hover=standard])_&_[data-sidebar=menu-button]:hover]:bg-transparent';
export const popup = (grid: boolean) =>
  grid
    ? 'w-[calc(var(--button-width)+6px)] min-w-60 [&_[data-popup-row]]:pl-2 [&_[data-popup-row]]:pr-1.5 [&_[data-popup-row]]:gap-2'
    : 'w-60 min-w-0';

export const BADGE_TOP = 'top-[calc((var(--row-h,32px)_-_20px)/2)]';
export const ACTION_TOP = 'top-[calc((var(--row-h,32px)_-_24px)/2)]';
export const BUTTON_BASE =
  'peer/menu-button relative z-10 flex w-full cursor-pointer select-none items-center gap-2 pl-2 text-left outline-none disabled:opacity-50 disabled:pointer-events-none transition-[padding] duration-80 pr-[var(--row-gutter)] group-hover/menu-item:pr-[var(--row-gutter-hover)] group-focus-within/menu-item:pr-[var(--row-gutter-hover)] group-hover/menu-sub-item:pr-[var(--row-gutter-hover)] group-focus-within/menu-sub-item:pr-[var(--row-gutter-hover)] group-data-[action-open]/menu-item:pr-[var(--row-gutter-hover)] group-data-[action-open]/menu-sub-item:pr-[var(--row-gutter-hover)]';
export const SUB_BUTTON_BASE =
  'relative z-10 flex w-full cursor-pointer select-none items-center gap-2 pl-2 text-left outline-none transition-[padding] duration-80 pr-[var(--row-gutter)] group-hover/menu-sub-item:pr-[var(--row-gutter-hover)] group-focus-within/menu-sub-item:pr-[var(--row-gutter-hover)] group-data-[action-open]/menu-sub-item:pr-[var(--row-gutter-hover)]';
export const body = (compact: boolean) =>
  compact
    ? 'text-[length:var(--fs-body-compact,12px)] leading-[var(--lh-body-compact,18px)]'
    : 'text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)]';

export const menuList = 'relative flex w-full min-w-0 flex-col gap-0.5 select-none';
export const subMenu =
  'relative ml-[15px] flex min-w-0 flex-col gap-0.5 border-l border-border pl-2 select-none';
