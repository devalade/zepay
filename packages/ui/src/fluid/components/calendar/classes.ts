import { cn } from '../../lib/utils';
const bodyType =
  'text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)] group-data-[size=compact]/calendar:text-[length:var(--fs-body-compact,12px)] group-data-[size=compact]/calendar:leading-[var(--lh-body-compact,18px)]';
const captionType =
  'text-[length:var(--fs-caption,12px)] leading-[var(--lh-caption,16px)] group-data-[size=compact]/calendar:text-[length:var(--fs-caption-compact,11px)] group-data-[size=compact]/calendar:leading-[var(--lh-caption-compact,14px)]';
const normal = "[font-variation-settings:'wght'_400,'opsz'_14]";
const bold = "[font-variation-settings:'wght'_550,'opsz'_18]";
const radius =
  'rounded-lg group-data-[radius=pill]/calendar:rounded-full group-data-[radius=sharp]/calendar:rounded-[1px]';
export const root =
  'group/calendar rounded-[inherit] bg-inherit w-fit data-[fill=true]:w-full data-[week-numbers=true]:[--calendar-caption-nav:calc(var(--cell-size)*0.75+var(--calendar-col))] overflow-x-clip [--calendar-col:var(--cell-size)]';
export const body = 'p-2 bg-inherit';
export const months =
  'relative isolate flex bg-inherit group-data-[layout=vertical]/calendar:flex-col group-data-[layout=vertical]/calendar:gap-4 group-data-[fill=true]/calendar:w-full';
export const strip =
  '-mx-2 -mb-2 flex flex-row gap-x-6 px-2 pb-2 [mask-image:linear-gradient(to_right,transparent,black_8px,black_calc(100%-8px),transparent)] group-data-[fill=true]/calendar:min-w-0 group-data-[fill=true]/calendar:flex-1 group-data-[layout=vertical]/calendar:pointer-events-none group-data-[layout=vertical]/calendar:-mx-1 group-data-[layout=vertical]/calendar:-mb-6 group-data-[layout=vertical]/calendar:-mt-4 group-data-[layout=vertical]/calendar:flex-col group-data-[layout=vertical]/calendar:gap-4 group-data-[layout=vertical]/calendar:px-1 group-data-[layout=vertical]/calendar:pb-6 group-data-[layout=vertical]/calendar:pt-4 group-data-[layout=vertical]/calendar:[mask-image:linear-gradient(to_bottom,transparent_calc(var(--strip-clip-top,0px)+16px),black_calc(var(--strip-clip-top,0px)+16px+var(--cell-size)/4),black_calc(100%-24px),transparent)]';
export const month =
  'group/month flex flex-col shrink-0 min-w-0 w-[calc(var(--cell-size)*7)] group-data-[week-numbers=true]/calendar:w-[calc(var(--cell-size)*7.75)] group-data-[fill=true]/calendar:flex-1 group-data-[fill=true]/calendar:w-auto group-data-[layout=vertical]/calendar:pointer-events-auto';
export const caption =
  'relative flex h-[var(--cell-size)] items-center gap-1 justify-between pl-2 mb-1 group-[[data-layout=horizontal][data-number-months="2"]]/calendar:justify-center group-[[data-layout=horizontal][data-number-months="2"]]/calendar:pl-0 group-data-[week-numbers=true]/calendar:pl-[calc(var(--cell-size)*0.75+0.5rem)]';
export const captionText = cn(
  'col-start-1 row-start-1 whitespace-nowrap text-foreground [text-box:trim-both_cap_alphabetic]',
  bodyType,
  bold,
);
export const captionClip = 'relative inline-grid min-w-0';
export const captionOutgoing =
  'absolute inset-0 pointer-events-none [&>*]:absolute [&>*]:top-0 [&>*]:left-0';
export const captionLayer =
  'inline-grid group-data-[number-months="1"]/calendar:absolute group-data-[number-months="1"]/calendar:inset-y-0 group-data-[number-months="1"]/calendar:inset-x-[calc(-1*var(--calendar-stride,0px))] group-data-[number-months="1"]/calendar:pointer-events-none group-data-[number-months="1"]/calendar:[mask-image:linear-gradient(to_left,transparent_calc(var(--calendar-stride,0px)+var(--calendar-col)*2),black_calc(var(--calendar-stride,0px)+var(--calendar-col)*2+24px))] group-[[data-layout=horizontal][data-number-months="2"]]/calendar:absolute group-[[data-layout=horizontal][data-number-months="2"]]/calendar:inset-0 group-[[data-layout=horizontal][data-number-months="2"]]/calendar:pointer-events-none' +
  ' group-[[data-layout=horizontal][data-number-months="2"]]/calendar:group-data-[display-index="0"]/month:right-[calc(-1*var(--calendar-stride,0px))] group-[[data-layout=horizontal][data-number-months="2"]]/calendar:group-data-[display-index="1"]/month:left-[calc(-1*var(--calendar-stride,0px))] group-[[data-layout=horizontal][data-number-months="2"]]/calendar:group-data-[display-index="0"]/month:[mask-image:linear-gradient(to_right,transparent_var(--calendar-caption-nav,var(--calendar-col)),black_calc(var(--calendar-caption-nav,var(--calendar-col))+24px))] group-[[data-layout=horizontal][data-number-months="2"]]/calendar:group-data-[display-index="1"]/month:[mask-image:linear-gradient(to_left,transparent_var(--calendar-col),black_calc(var(--calendar-col)+24px))] group-[[data-nav-hidden=true][data-number-months="1"]]/calendar:[mask-image:linear-gradient(to_left,transparent_var(--calendar-stride,0px),black_calc(var(--calendar-stride,0px)+24px))]';
export const captionInner =
  'inline-grid group-data-[number-months="1"]/calendar:absolute group-data-[number-months="1"]/calendar:inset-y-0 group-data-[number-months="1"]/calendar:inset-x-[var(--calendar-stride,0px)] group-data-[number-months="1"]/calendar:flex group-data-[number-months="1"]/calendar:items-center group-data-[number-months="1"]/calendar:pl-2 group-[[data-number-months="1"][data-week-numbers=true]]/calendar:pl-[calc(var(--cell-size)*0.75+8px)] group-[[data-layout=horizontal][data-number-months="2"]]/calendar:absolute group-[[data-layout=horizontal][data-number-months="2"]]/calendar:inset-0 group-[[data-layout=horizontal][data-number-months="2"]]/calendar:flex group-[[data-layout=horizontal][data-number-months="2"]]/calendar:items-center group-[[data-layout=horizontal][data-number-months="2"]]/calendar:justify-center' +
  ' group-[[data-layout=horizontal][data-number-months="2"]]/calendar:group-data-[display-index="0"]/month:right-[var(--calendar-stride,0px)] group-[[data-layout=horizontal][data-number-months="2"]]/calendar:group-data-[display-index="1"]/month:left-[var(--calendar-stride,0px)] group-[[data-layout=horizontal][data-number-months="2"][data-week-numbers=true]]/calendar:pl-[calc(var(--cell-size)*0.75)]';
export const nav = (twoUp: boolean, direction: number, weekNumbers: boolean) =>
  cn(
    'flex items-center isolate',
    twoUp
      ? cn(
          'absolute! top-1/2 -translate-y-1/2',
          direction < 0
            ? weekNumbers
              ? 'left-[calc(var(--cell-size)*0.75)]'
              : 'left-0'
            : 'right-0',
        )
      : 'relative ml-auto',
  );
export const navSlot = 'flex w-[var(--calendar-col,var(--cell-size))] justify-center';
export const navChevron = (direction: number, stacked: boolean, rtl: boolean) =>
  stacked
    ? direction < 0
      ? '-rotate-90'
      : 'rotate-90'
    : direction < 0 !== rtl
      ? 'rotate-180'
      : '';
export const grid = 'flex flex-col';
export const weeks = 'relative';
export const weeksPanel = 'flex flex-col';
export const weeksOutgoing = 'absolute inset-0 pointer-events-none';
export const days = 'flex flex-col';
export const week = 'flex';
export const weekdays = 'flex';
export const weekday = cn(
  'flex items-center justify-center w-[var(--cell-size)] h-[calc(var(--cell-size)*0.8)] supports-[width:round(1px,1px)]:h-[round(down,calc(var(--cell-size)*0.8),1px)] text-muted-foreground group-data-[fill=true]/calendar:flex-1 group-data-[fill=true]/calendar:w-auto group-data-[fill=true]/calendar:min-w-0',
  captionType,
);
export const weekNumber = cn(
  'flex w-[calc(var(--cell-size)*0.75)] shrink-0 items-center justify-center tabular-nums text-muted-foreground opacity-60 in-[[data-slot=calendar-week]]:h-[var(--cell-size)]',
  captionType,
);
export const cell =
  'group/cell relative flex items-center justify-center p-0 shrink-0 size-[var(--cell-size)] group-data-[fill=true]/calendar:aspect-square group-data-[fill=true]/calendar:max-h-[var(--cell-size)] group-data-[fill=true]/calendar:min-w-0 group-data-[fill=true]/calendar:flex-1 group-data-[fill=true]/calendar:size-auto';
export const day = cn(
  'group/day relative z-[2] flex items-center justify-center p-0 outline-none select-none tabular-nums size-[var(--cell-size)] shrink-0 cursor-pointer text-foreground transition-[color,background-color,font-variation-settings] duration-80 group-data-[picking=true]/calendar:transition-[color] data-[committed=true]:transition-none group-data-[fill=true]/calendar:aspect-square group-data-[fill=true]/calendar:h-full group-data-[fill=true]/calendar:w-auto group-data-[fill=true]/calendar:max-w-full has-data-[slot=calendar-day-detail]:flex-col has-data-[slot=calendar-day-detail]:gap-2 group-data-[outside=true]/cell:text-muted-foreground group-data-[outside=true]/cell:opacity-60 data-[unavailable=true]:cursor-default data-[unavailable=true]:text-muted-foreground data-[unavailable=true]:opacity-50 data-[booked=true]:line-through data-[selected=true]:bg-foreground data-[selected=true]:text-background data-[preview-end=true]:text-background',
  radius,
  bodyType,
  normal,
  "group-data-[today=true]/cell:[font-variation-settings:'wght'_550,'opsz'_18]",
);
export const number = '[text-box:trim-both_cap_alphabetic]';
export const dayDetail = cn(
  'whitespace-nowrap text-muted-foreground [text-box:trim-both_cap_alphabetic] group-data-[selected=true]/day:text-inherit! group-data-[preview-end=true]/day:text-inherit! group-data-[selected=true]/day:[&_*]:text-inherit! group-data-[preview-end=true]/day:[&_*]:text-inherit!',
  captionType,
  normal,
);
export const todayDot =
  'absolute bottom-[14%] left-1/2 size-1 -translate-x-1/2 rounded-full bg-current';
export const band = 'pointer-events-none absolute inset-y-0 bg-hover';
export const hoverLayers = 'pointer-events-none absolute inset-0';
const layer = 'pointer-events-none absolute left-0 top-0';
export const hoverFill = cn(
  layer,
  radius,
  'z-[1] bg-transparent before:pointer-events-none before:absolute before:inset-px before:rounded-[inherit] before:bg-[var(--day-press)] before:transition-[box-shadow,background-color] before:[transition-duration:180ms,80ms] before:[transition-timing-function:cubic-bezier(0.23,1,0.32,1),ease] [--day-press:var(--hover)] before:shadow-[0_0_0_1px_var(--day-press)] data-[solid=true]:bg-foreground data-[solid=true]:before:hidden [[data-pressed=true]&:not([data-filled=true])]:[--day-press:var(--active)] [[data-pressed=true]&:not([data-filled=true])]:before:shadow-none',
);
export const hoverOutline = cn(
  layer,
  radius,
  'z-[3] bg-transparent before:pointer-events-none before:absolute before:inset-px before:border before:border-background before:transition-opacity before:duration-80 before:rounded-[7px] group-data-[radius=pill]/calendar:before:rounded-full group-data-[radius=sharp]/calendar:before:rounded-none before:opacity-0 data-[filled=true]:before:opacity-40 [[data-filled=true]&[data-pressed=true]]:before:opacity-100',
);
export const focusRing = cn(
  layer,
  'z-[3] border border-[color:var(--focus-ring,#6B97FF)] rounded-[10px] group-data-[radius=pill]/calendar:rounded-full group-data-[radius=sharp]/calendar:rounded-[3px]',
);
export const rangeGhost = 'pointer-events-none absolute inset-0 flex items-center justify-center';
export const ghostEnd = cn(
  'relative bg-foreground size-[var(--cell-size)] group-data-[fill=true]/calendar:aspect-square group-data-[fill=true]/calendar:h-full group-data-[fill=true]/calendar:w-auto group-data-[fill=true]/calendar:max-w-full',
  radius,
);
export const stickyWeekdays = 'sticky top-0 z-[4] flex bg-inherit [&>*]:flex-1';
export const stackedNav =
  'absolute right-0 top-[calc(var(--cell-size)*0.8_+_16px)] z-[3] flex h-[var(--cell-size)] items-center supports-[width:round(1px,1px)]:top-[calc(round(down,var(--cell-size)*0.8,1px)_+_16px)]';
export const srOnly = 'sr-only';

const fade =
  'linear-gradient(to bottom, transparent calc(var(--strip-clip-top,0px) + 16px), #000 calc(var(--strip-clip-top,0px) + 16px + var(--cell-size) / 4), #000 calc(100% - 24px), transparent)';
const holeSize = 'calc(var(--calendar-col) * 2 + 16px) calc(var(--cell-size) + 4px)';
export const stackedMask = {
  maskImage:
    fade +
    ', linear-gradient(to left, #000 calc(100% - 16px), transparent), linear-gradient(to bottom, #000 calc(100% - 4px), transparent)',
  maskSize: '100% 100%, ' + holeSize + ', ' + holeSize,
  maskPosition: '0 0, right 4px top 16px, right 4px top 16px',
  maskRepeat: 'no-repeat',
  maskComposite: 'subtract, intersect',
};
