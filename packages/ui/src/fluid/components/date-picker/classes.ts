const segment =
  'relative z-[1] inline-flex h-full items-center outline-none transition-[color] duration-80 focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)] px-2 group-data-[size=compact]/date-picker:px-1.5 group-data-[two-rows=true]/date-picker:px-1.5 rounded-[var(--segment-radius)]';
const typography =
  'text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)] data-[size=compact]:text-[length:var(--fs-body-compact,12px)] data-[size=compact]:leading-[var(--lh-body-compact,18px)]';
const row = 'h-full group-data-[two-rows=true]/date-picker:h-[var(--row-height)]';
export const root = [
  'group/date-picker relative inline-flex items-center h-9 data-[size=compact]:h-7 data-[two-rows=true]:h-auto! data-[two-rows=true]:flex-wrap',
  typography,
  'data-[variant=outline]:border data-[variant=outline]:border-border data-[variant=outline]:bg-transparent data-[variant=outline]:p-0.5 data-[variant=outline]:data-[two-rows=true]:p-1 data-[variant=outline]:rounded-lg data-[variant=outline]:data-[radius=pill]:rounded-full data-[variant=outline]:data-[radius=sharp]:rounded-[1px] data-[variant=outline]:min-w-[160px] data-[variant=outline]:data-[size=compact]:min-w-[128px] data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50',
  '[--segment-radius:8px] data-[radius=pill]:[--segment-radius:9999px] data-[radius=sharp]:[--segment-radius:1px] data-[variant=outline]:[--segment-radius:5px] data-[variant=outline]:data-[radius=pill]:[--segment-radius:17px] data-[variant=outline]:data-[radius=sharp]:[--segment-radius:0px] [--row-height:36px] data-[size=compact]:[--row-height:28px] data-[variant=outline]:[--row-height:30px] data-[variant=outline]:data-[size=compact]:[--row-height:22px]',
].join(' ');
export const date =
  row +
  ' inline-flex items-center group-[[data-variant=outline][data-time-kind=none]]/date-picker:flex-1 group-data-[two-rows=true]/date-picker:order-1';
export const trigger =
  segment +
  ' gap-1.5 group-data-[size=compact]/date-picker:gap-1 cursor-pointer whitespace-nowrap group-[[data-variant=outline][data-time-kind=none]]/date-picker:flex-1 text-foreground data-[placeholder=true]:text-muted-foreground data-[open=true]:bg-active data-[open=true]:text-foreground';
export const typedTrigger =
  trigger +
  ' cursor-text! data-[open=true]:bg-transparent! has-[input:focus-visible]:ring-1 has-[input:focus-visible]:ring-[color:var(--focus-ring,#6B97FF)]';
export const icon =
  'inline-flex shrink-0 text-muted-foreground [&_svg]:size-4 group-data-[size=compact]/date-picker:[&_svg]:size-3.5';
export const label =
  'inline-grid text-left tabular-nums [&>span]:col-start-1 [&>span]:row-start-1 [&>span]:[text-box:trim-both_cap_alphabetic]';
export const placeholderSizer = 'invisible col-start-1 row-start-1 whitespace-pre';
export const labelSizer =
  'invisible col-start-1 row-start-1 inline-flex whitespace-pre [&>span]:inline-grid [&>span>span]:col-start-1 [&>span>span]:row-start-1 [&>span>span]:[text-box:trim-both_cap_alphabetic]';
export const text =
  'col-start-1 row-start-1 w-full min-w-0 rounded-none bg-transparent p-0 text-left tabular-nums text-inherit outline-none placeholder:text-muted-foreground';
export const clear =
  row +
  ' relative z-[1] ml-auto inline-flex shrink-0 cursor-pointer items-center justify-center text-muted-foreground outline-none hover:text-foreground group-data-[two-rows=true]/date-picker:order-2 group-data-[two-rows=true]/date-picker:ml-0 focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)] w-7 group-data-[size=compact]/date-picker:w-6 rounded-[var(--segment-radius)] [&_svg]:size-4 group-data-[size=compact]/date-picker:[&_svg]:size-3.5';
export const popup =
  'group/picker-popup min-w-0 overflow-hidden ' +
  typography +
  ' data-[initial-open=true]:opacity-0 data-[initial-open=true]:[transform:translateY(var(--popup-enter-y))_scaleY(0.96)]';
export const content =
  'flex rounded-[inherit] bg-inherit p-1 flex-row group-data-[stacked=true]/picker-popup:flex-col group-[[data-stacked=true][data-months="2"]]/picker-popup:max-h-[min(560px,var(--popup-available-height,560px))] group-[[data-stacked=true][data-months="2"]]/picker-popup:overflow-y-auto';
export const calendar =
  'rounded-lg group-data-[radius=sharp]/picker-popup:rounded-[1px] bg-inherit';
export const presets =
  'relative flex flex-col gap-0.5 p-1 shrink-0 w-[152px] border-r border-border pr-2 group-data-[stacked=true]/picker-popup:w-auto group-data-[stacked=true]/picker-popup:mt-1 group-data-[stacked=true]/picker-popup:border-r-0 group-data-[stacked=true]/picker-popup:border-t group-data-[stacked=true]/picker-popup:pt-2';
const optionSize =
  ' h-9 px-2 group-data-[size=compact]/picker-popup:h-7 group-data-[size=compact]/picker-popup:px-1.5 rounded-lg group-data-[radius=sharp]/picker-popup:rounded-[1px]';
export const preset =
  'relative z-10 flex shrink-0 cursor-pointer items-center text-left whitespace-nowrap outline-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)] transition-[color] duration-80 text-muted-foreground aria-pressed:text-foreground data-[fluid-hover-active]:text-foreground' +
  optionSize;
export const presetLabel =
  'inline-grid [&>span]:col-start-1 [&>span]:row-start-1 [&>span]:transition-[color,font-variation-settings] [&>span]:duration-80 [&>span]:[text-box:trim-both_cap_alphabetic]';
export const presetSizer = "invisible [font-variation-settings:'wght'_550,'opsz'_18]";
export const timeFieldHost = 'contents';
export const time =
  segment +
  ' gap-1.5 group-data-[size=compact]/date-picker:gap-1 cursor-text has-[input:focus-visible]:ring-1 has-[input:focus-visible]:ring-[color:var(--focus-ring,#6B97FF)] pointer-coarse:text-base';
export const timeInputGrid =
  'inline-grid [&>*]:col-start-1 [&>*]:row-start-1 [&>input]:w-full [&>input]:min-w-0 [&>input]:rounded-none [&>input]:bg-transparent [&>input]:p-0 [&>input]:text-left [&>input]:tabular-nums [&>input]:text-inherit [&>input]:outline-none [&>input]:placeholder:text-muted-foreground';
export const timeInputSizer = 'invisible col-start-1 row-start-1 whitespace-pre tabular-nums';
export const timeSuffix = 'inline-flex data-[editing=true]:invisible';
export const duration = 'whitespace-nowrap text-muted-foreground';
export const timeDivider = 'relative z-[1] mx-0.5 h-4 w-px shrink-0 bg-border';
export const rowDivider = 'order-3 my-1 h-px basis-full bg-border';
export const times =
  row + ' inline-flex items-center group-data-[two-rows=true]/date-picker:order-4';
export const timePopup =
  'group/picker-popup min-w-0 overflow-hidden data-[open=false]:pointer-events-none ' + typography;
export const timeScroll = 'max-h-[min(240px,var(--popup-available-height,240px))]';
export const timeViewport =
  'scroll-fade h-auto max-h-[min(240px,var(--popup-available-height,240px))] [--scroll-fade-size:32px]';
export const timeList =
  'relative flex flex-col gap-0.5 p-1 min-w-[112px] data-[duration=true]:min-w-[180px]';
export const timeOption =
  'relative z-10 flex shrink-0 cursor-pointer items-center gap-1.5 tabular-nums transition-[color] duration-80 text-muted-foreground aria-selected:text-foreground data-[active=true]:text-foreground' +
  optionSize;
export const timeOptionLabel = presetLabel;
export const timeOptionSizer = presetSizer;
export const timeOptionDuration =
  'text-muted-foreground opacity-60 [text-box:trim-both_cap_alphabetic]';
export const timeHover =
  'pointer-events-none absolute top-0 left-0 z-0 rounded-lg bg-hover group-data-[radius=sharp]/picker-popup:rounded-[1px]';
