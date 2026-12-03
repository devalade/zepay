import * as sidebarStyle from './classes';
import { shortcut, shortcutRow } from '../tooltip/classes';
import { Component, Mount, Subscription, UiSchema, type View } from '@effect/ui';
import { Html } from '@effect/ui/html';
import type { ButtonElement } from '@effect/ui-kit';
import { Effect, Queue, Schema, Stream, type Scope } from 'effect';
import { cn } from '../../lib/utils';
import { Icon } from '../icons';
import { KeyCaps } from '../key-cap';
import { ScrollArea } from '../scroll-area';
import { shapeClass, shapeRadius } from '../shape';
import { Tooltip } from '../tooltip';
import {
  mountProvider,
  mountRail,
  mountSheet,
  mountShell,
  type SidebarEvent,
} from './behaviour';
import {
  SIDEBAR_KEYBOARD_SHORTCUT,
  SIDEBAR_KEYBOARD_SHORTCUT_RIGHT,
  SIDEBAR_WIDTH,
  SIDEBAR_WIDTH_MOBILE,
} from './constants';
import { RunCollapse } from './menu';

export * from './constants';
export * from './menu';

export type Side = 'left' | 'right';
export type Variant = 'sidebar' | 'floating' | 'inset';
export type Peek = 'hover' | 'click' | 'none';

const stream =
  (setup: (element: HTMLElement, emit: (event: SidebarEvent) => void) => () => void) =>
  (element: HTMLElement) =>
    Stream.callback<SidebarEvent>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => setup(element, (event) => Queue.offerUnsafe(queue, event))),
        (dispose) => Effect.sync(dispose),
      ),
    );
/** The breakpoint watch and the bare toggle key, on the wrapper. */
export const RunSidebarProvider = Mount.makeStream(
  'RunSidebarProvider',
  { args: {} },
  stream(mountProvider),
);
/** The shell's width spring and the peek's hover intent. */
export const RunSidebarShell = Mount.makeStream(
  'RunSidebarShell',
  { args: {} },
  stream(mountShell),
);
/** The rail's drag-to-resize and click-to-collapse. */
export const RunSidebarRail = Mount.makeStream('RunSidebarRail', { args: {} }, stream(mountRail));
/** The mobile drawer's entrance, focus and scroll lock. */
export const RunSidebarSheet = Mount.makeStream(
  'RunSidebarSheet',
  { args: {} },
  stream(mountSheet),
);

export const SidebarProviderProps = Schema.Struct({
  id: Schema.String,
  /** The desktop rail starts open; true by default. */
  defaultOpen: Schema.optional(Schema.Boolean),
  /** The rail's starting width, a CSS length. */
  width: Schema.optional(Schema.String),
  /** Controls the desktop open state: a change here opens or collapses the
   * rail; the rail still reports its own toggles through OpenChanged. */
  open: Schema.optional(Schema.Boolean),
});
export const SidebarModel = Schema.Struct({
  open: Schema.Boolean,
  openMobile: Schema.Boolean,
  /** Below the provider's mobile breakpoint: the rail becomes a drawer. */
  isMobile: Schema.Boolean,
  /** Live rail width (a CSS length); drag-resize writes px. */
  width: Schema.String,
  /** The collapsed sidebar floating out as an overlay (peek mode). */
  isPeeking: Schema.Boolean,
  /** A rail drag in progress: the width tracks the pointer 1:1. */
  isResizing: Schema.Boolean,
  /** Collapsible groups' open state by key; absent means defaultOpen. */
  groups: Schema.Record(Schema.String, Schema.Boolean),
});
export type SidebarModel = typeof SidebarModel.Type;
const SidebarMessage = UiSchema.TaggedEnum({
  ReportedSidebar: { event: Schema.declare((_: unknown): _ is SidebarEvent => true) },
  ClickedTrigger: {},
  ClickedPeekStrip: {},
  ClickedScrim: {},
  PressedSheetEscape: {},
  ClickedGroupLabel: { key: Schema.String, defaultOpen: Schema.Boolean },
  SyncedOpen: { open: Schema.Boolean },
});
export const SidebarEvents = UiSchema.TaggedEnum({
  /** The desktop open state changed (persist it, as upstream's cookie). */
  OpenChanged: { open: Schema.Boolean },
});

/** Upstream's SidebarProvider: owns the open rail, the mobile drawer, the
 * live width, the peek and each collapsible group. A headless component: the
 * consumer lays out `SidebarWrapper`, `SidebarPanel`, `SidebarInset` and the
 * rest with the parts it hands the view. */
export const SidebarProvider = Html.component({
  name: 'FluidSidebar',
  props: SidebarProviderProps,
  model: SidebarModel,
  message: SidebarMessage,
  events: SidebarEvents,
}).make({
  init: ({ props }) => ({
    open: props.open ?? props.defaultOpen ?? true,
    openMobile: false,
    isMobile: false,
    width: props.width ?? SIDEBAR_WIDTH,
    isPeeking: false,
    isResizing: false,
    groups: {},
  }),
  update: ($, message) => {
    const setOpen = (open: boolean) =>
      open === $.model.open
        ? $.model
        : // Pinning open (or collapsing) always ends a peek.
          $.evolve({ open, isPeeking: false }).emit(SidebarEvents.OpenChanged({ open }));
    const toggle = () =>
      $.model.isMobile ? $.evolve({ openMobile: (open) => !open }) : setOpen(!$.model.open);
    return SidebarMessage.match(message, {
      ClickedTrigger: toggle,
      ClickedPeekStrip: () =>
        $.model.isPeeking || $.model.open ? $.model : $.evolve({ isPeeking: true }),
      ClickedScrim: () => $.evolve({ openMobile: false }),
      PressedSheetEscape: () => $.evolve({ openMobile: false }),
      ClickedGroupLabel: ({ key, defaultOpen }) =>
        $.evolve({ groups: (groups) => ({ ...groups, [key]: !(groups[key] ?? defaultOpen) }) }),
      SyncedOpen: ({ open }) =>
        open === $.model.open ? $.model : $.evolve({ open, isPeeking: false }),
      ReportedSidebar: ({ event }) => {
        switch (event._tag) {
          case 'Toggled':
            return toggle();
          case 'OpenSet':
            return setOpen(event.open);
          case 'MobileOpenSet':
            return $.evolve({ openMobile: event.open });
          case 'MobileDetected':
            return $.model.isMobile === event.mobile
              ? $.model
              : $.evolve({ isMobile: event.mobile, openMobile: false });
          case 'Resized':
            return $.model.width === event.width ? $.model : $.evolve({ width: event.width });
          case 'ResizeChanged':
            return $.evolve({ isResizing: event.resizing });
          case 'PeekChanged':
            return $.model.isPeeking === event.peeking || (event.peeking && $.model.open)
              ? $.model
              : $.evolve({ isPeeking: event.peeking });
        }
      },
    });
  },
  subscriptions: ({ props }) =>
    props.open === undefined
      ? []
      : [
          Subscription.make('open', props.open, (open) =>
            Stream.make(SidebarMessage.SyncedOpen({ open })),
          ),
        ],
  parts: (p, model) => {
    const M = SidebarMessage;
    const reported = Mount.map((event: SidebarEvent) => M.ReportedSidebar({ event }));
    return {
      id: p.props.id,
      open: model.open,
      openMobile: model.openMobile,
      isMobile: model.isMobile,
      width: model.width,
      isPeeking: model.isPeeking,
      isResizing: model.isResizing,
      /** A collapsible group's open state, by key. */
      groupOpen: (key: string, defaultOpen = true) => model.groups[key] ?? defaultOpen,
      wrapper: p.part('div', (b) => b.onMount(RunSidebarProvider({}).pipe(reported))),
      shell: p.part('div', (b) => b.onMount(RunSidebarShell({}).pipe(reported))),
      rail: p.part('button', (b) => b.onMount(RunSidebarRail({}).pipe(reported))),
      peekStrip: p.part('button', (b) => b.on('click', M.ClickedPeekStrip())),
      trigger: p.part('button', (b) => b.on('click', M.ClickedTrigger())),
      scrim: p.part('div', (b) => b.on('click', M.ClickedScrim())),
      sheet: p.part('dialog', (b) =>
        b
          .on('keydown', ({ key }) => (key === 'Escape' ? M.PressedSheetEscape() : undefined), {
            preventDefault: true,
          })
          .onMount(RunSidebarSheet({}).pipe(reported)),
      ),
      groupLabel: p.part('button', (b, key: string, defaultOpen: boolean) =>
        b.on('click', M.ClickedGroupLabel({ key, defaultOpen })),
      ),
    };
  },
});
export type SidebarParts = Component.Headless.Parts<typeof SidebarProvider>;

/** The size, corner and icon ladder the parts draw with. */
export interface SidebarLook {
  readonly size?: 'default' | 'compact';
  readonly radius?: 'rounded' | 'pill' | 'sharp';
  readonly icons?: string;
}

const semibold = "'wght' 550, 'opsz' 18";
const shortcutKey = (side: Side) =>
  side === 'right' ? SIDEBAR_KEYBOARD_SHORTCUT_RIGHT : SIDEBAR_KEYBOARD_SHORTCUT;
/** The keystroke chip on the tooltips' inverted surface. */
export const ShortcutChip = <Msg>(h: Html.H<Msg>, key: string) =>
  KeyCaps(h, { keys: key, tone: 'inverted', className: shortcut });
/** A tooltip line with a trailing keystroke chip (trigger, header actions). */
export const WithShortcut = <Msg>(h: Html.H<Msg>, label: string, key: string) => [
  h.span
    .class(shortcutRow)
    .children(
      h.span.class('[text-box:trim-both_cap_alphabetic]').children(label),
      ShortcutChip(h, key),
    ),
];

export interface SidebarWrapperProps {
  readonly peek?: Peek;
  /** The toggle key; null disables it. Defaults by side ("[" / "]"). */
  readonly shortcut?: string | null;
  readonly side?: Side;
  readonly mobileBreakpoint?: number;
  readonly widthMobile?: string;
  readonly className?: string;
  readonly style?: Readonly<Record<string, string>>;
}
/** SidebarProvider's wrapper: carries the live width as --sidebar-width,
 * watches the mobile breakpoint and answers the bare toggle key. Chain the
 * shell and the inset on as its children. */
export const SidebarWrapper = <Msg>(
  h: Html.H<Msg>,
  sidebar: SidebarParts,
  props: SidebarWrapperProps = {},
) => {
  const shortcut =
    props.shortcut === undefined
      ? props.side === 'right'
        ? SIDEBAR_KEYBOARD_SHORTCUT_RIGHT
        : SIDEBAR_KEYBOARD_SHORTCUT
      : props.shortcut;
  return sidebar.wrapper(
    h.div
      .attrs({
        'data-slot': 'sidebar-wrapper',
        'data-sidebar-root': sidebar.id,
        'data-shortcut': shortcut ?? '',
        'data-breakpoint': String(props.mobileBreakpoint ?? 768),
      })
      .class(
        cn(
          sidebarStyle.provider,
          'group/sidebar-wrapper relative flex w-full',
          props.className ?? 'min-h-svh',
        ),
      )
      .style({
        '--sidebar-width': sidebar.width,
        '--sidebar-width-mobile': props.widthMobile ?? SIDEBAR_WIDTH_MOBILE,
        ...props.style,
      }),
  );
};

export interface SidebarPanelProps extends SidebarLook {
  readonly side?: Side;
  readonly variant?: Variant;
  readonly collapsible?: 'offcanvas' | 'none';
  /** The sidebar variant's inner-edge border. Default true. */
  readonly bordered?: boolean;
  /** Pins the rail's tooltip open (a demo's subject); dragging hides it. */
  readonly railTooltipOpen?: boolean;
  /** The resize/collapse rail on the inner edge. Default true. */
  readonly rail?: boolean;
  readonly peek?: Peek;
  readonly mobileBreakpoint?: number;
  /** The shell's height: h-svh in an app, h-full inside a bounded frame. */
  readonly height?: 'h-svh' | 'h-full';
  /** Surface the floating card / peek / drawer sits on (default 1). */
  readonly surfaceLevel?: number;
  readonly className?: string;
}
const surface = (level: number) => `bg-surface-${level} shadow-surface-3`;
const hiddenBelow: Record<number, string> = {
  640: 'max-sm:hidden max-sm:opacity-0',
  768: 'max-md:hidden max-md:opacity-0',
  1024: 'max-lg:hidden max-lg:opacity-0',
  1280: 'max-xl:hidden max-xl:opacity-0',
};

/** Sidebar: the desktop rail (sliding column and the rail handle), the peek
 * strip and overlay while collapsed, or the mobile drawer. */
export function SidebarPanel<Msg, C extends View.Children<Msg>>(
  h: Html.H<Msg>,
  sidebar: SidebarParts,
  props: SidebarPanelProps,
  children: C,
) {
  return props.collapsible !== 'none' && sidebar.isMobile
    ? Sheet(h, sidebar, props, children)
    : Desktop(h, sidebar, props, children);
}

/** The mobile drawer: a scrim and a panel two surfaces up, sliding in from
 * the sidebar's edge; the scrim or Escape closes it. */
function Sheet<Msg, C extends View.Children<Msg>>(
  h: Html.H<Msg>,
  sidebar: SidebarParts,
  props: SidebarPanelProps,
  children: C,
) {
  const side = props.side ?? 'left';
  const level = Math.min((props.surfaceLevel ?? 1) + 2, 8);
  if (!sidebar.openMobile) return h.div.key('sheet-closed').attr('hidden', '');
  return h.div
    .key('sheet')
    .class('contents')
    .children(
      sidebar.scrim(
        h.div
          .class('fixed inset-0 bg-black/40 dark:bg-black/80 z-[var(--z-overlay,40)]')
          .attr('data-sidebar', 'scrim'),
      ),
      sidebar
        .sheet(
          h.dialog
            .attrs({
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': 'Sidebar',
              tabindex: '-1',
              'data-sidebar': 'sidebar',
              'data-mobile': 'true',
              'data-side': side,
            })
            .class(
              cn(
                'fixed inset-y-0 z-[var(--z-modal,50)] flex flex-col overflow-hidden outline-none',
                side === 'left' ? 'left-0' : 'right-0',
                surface(level),
              ),
            )
            .style({
              width: 'var(--sidebar-width-mobile)',
              '--sidebar-surface': `var(--surface-${level})`,
            }),
        )
        .children(children),
    );
}

function Desktop<Msg, C extends View.Children<Msg>>(
  h: Html.H<Msg>,
  sidebar: SidebarParts,
  props: SidebarPanelProps,
  children: C,
) {
  const side = props.side ?? 'left',
    variant = props.variant ?? 'sidebar',
    bordered = props.bordered ?? true,
    peek = props.peek ?? 'none';
  const level = Math.min((props.surfaceLevel ?? 1) + 1, 8);
  const container = shapeClass(props.radius, 'rounded-xl', 'rounded-3xl');
  const height = props.height ?? 'h-svh';
  const inner = (extra: string) =>
    h.div
      .key('inner')
      .attrs({
        'data-sidebar': 'sidebar',
        'data-side': side,
        'data-bordered': String(bordered && variant === 'sidebar'),
        'data-radius': props.radius ?? 'rounded',
      })
      .style(variant === 'floating' ? { '--sidebar-surface': `var(--surface-${level})` } : {})
      .class(
        cn(
          'flex h-full w-full min-h-0 flex-col',
          extra,
          bordered &&
            variant === 'sidebar' &&
            (side === 'left' ? 'border-r border-border' : 'border-l border-border'),
        ),
      )
      .children(children);
  if (props.collapsible === 'none')
    return h.div
      .key('fixed')
      .attrs({ 'data-slot': 'sidebar', 'data-variant': variant, 'data-side': side })
      .class(
        cn(
          `peer sticky top-0 flex ${height} shrink-0 flex-col`,
          side === 'right' && 'order-last',
          props.className,
        ),
      )
      .style({ width: sidebar.width })
      .children(inner(''));
  const peekEnabled = peek !== 'none' && !sidebar.open && !sidebar.isResizing;
  const shown = sidebar.open && !sidebar.isMobile;
  const fade = shapeRadius(props.radius, 12, 24);
  const railHandle = () =>
    Tooltip(h, {
      key: 'sidebar-rail',
      props: {
        content: 'Drag to resize. Click to collapse',
        side: side === 'left' ? 'right' : 'left',
        radius: props.radius,
        sideOffset: 8,
        // Along a full-height handle, the tip rides with the pointer.
        followCursor: 'y',
        ...(sidebar.isResizing
          ? { forceOpen: false }
          : props.railTooltipOpen !== undefined
            ? { forceOpen: props.railTooltipOpen }
            : {}),
      },
      // Both lines re-apply the surface's text-box trim; the verbs are semibold.
      rich: [
        h.span
          .class('flex flex-col items-start gap-2')
          .children(
            h.span
              .class('[text-box:trim-both_cap_alphabetic]')
              .children(
                h.span.style({ fontVariationSettings: semibold }).children('Drag'),
                ' to resize',
              ),
            h.span
              .class('flex items-center gap-1.5')
              .children(
                h.span
                  .class('[text-box:trim-both_cap_alphabetic]')
                  .children(
                    h.span.style({ fontVariationSettings: semibold }).children('Click'),
                    ' to collapse',
                  ),
                ShortcutChip(h, shortcutKey(side)),
              ),
          ),
      ],
      trigger: (element) =>
        sidebar.rail(
          element
            .attrs({
              type: 'button',
              'data-sidebar': 'rail',
              'aria-label': 'Resize or collapse sidebar',
              tabindex: '-1',
            })
            .class(
              cn(
                'absolute inset-y-0 z-20 w-2 cursor-col-resize touch-none outline-none',
                side === 'left' ? 'right-0' : 'left-0',
                'after:absolute after:inset-y-0 after:w-px after:bg-transparent hover:after:bg-foreground/25 after:transition-colors after:duration-80',
                // A pinned tooltip lights the edge too, standing in for hover.
                props.railTooltipOpen && 'after:bg-foreground/25',
                side === 'left' ? 'after:right-0' : 'after:left-0',
                variant === 'floating' &&
                  (side === 'left' ? 'right-1 after:right-[3.5px]' : 'left-1 after:left-[3.5px]'),
                variant !== 'sidebar' &&
                  'after:inset-y-2 after:[mask-image:linear-gradient(to_bottom,transparent_var(--rail-fade-start),black_var(--rail-fade-end),black_calc(100%-var(--rail-fade-end)),transparent_calc(100%-var(--rail-fade-start)))]',
              ),
            )
            .style(
              variant !== 'sidebar'
                ? { '--rail-fade-start': `${fade}px`, '--rail-fade-end': `${fade + 24}px` }
                : {},
            ),
        ),
    });
  return sidebar
    .shell(
      h.div
        .key('shell')
        .attrs({
          'data-slot': 'sidebar',
          'data-state': sidebar.open ? 'expanded' : 'collapsed',
          'data-collapsible': sidebar.open ? '' : 'offcanvas',
          'data-variant': variant,
          'data-side': side,
          'data-peek': peekEnabled ? peek : 'none',
          'data-peeking': String(sidebar.isPeeking),
          'data-resizing': String(sidebar.isResizing),
          'data-shown': String(shown),
          // The runtime springs the width; this is where it settles.
          'data-width': shown ? sidebar.width : '0rem',
        })
        .class(
          cn(
            `peer shrink-0 sticky top-0 ${height}`,
            peekEnabled ? 'z-[var(--z-sticky,30)]' : 'overflow-hidden',
            side === 'right' && 'order-last',
            variant === 'inset' && '[--scroll-divider-inset:8px]',
            hiddenBelow[props.mobileBreakpoint ?? 768],
            props.className,
          ),
        )
        .style({ width: shown ? sidebar.width : '0rem' }),
    )
    .children(
      peekEnabled
        ? [
            sidebar
              .peekStrip(
                h.button.key('peek-strip').attrs({
                  type: 'button',
                  'aria-label': 'Peek sidebar',
                  'aria-expanded': `${sidebar.isPeeking}`,
                  'data-sidebar': 'peek-strip',
                }),
              )
              .class(
                cn(
                  'group/peek-strip absolute inset-y-0 z-40 w-3 cursor-pointer outline-none',
                  side === 'left' ? 'left-0' : 'right-0',
                ),
              )
              .children(
                h.span
                  .attr('aria-hidden', 'true')
                  .class(
                    cn(
                      'absolute inset-y-0 w-px bg-border opacity-0 transition-opacity duration-80 group-hover/peek-strip:opacity-100 group-focus-visible/peek-strip:opacity-100',
                      side === 'left' ? 'left-0' : 'right-0',
                    ),
                  ),
              ),
            sidebar.isPeeking
              ? h.div
                  .key('peek')
                  .attr('data-sidebar', 'peek')
                  .class(
                    cn(
                      'absolute inset-y-2 z-50 flex flex-col overflow-hidden',
                      side === 'left'
                        ? variant === 'floating'
                          ? 'left-2'
                          : 'left-0'
                        : variant === 'floating'
                          ? 'right-2'
                          : 'right-0',
                      container,
                      surface(level),
                    ),
                  )
                  .style({
                    width: `calc(${sidebar.width} - ${variant === 'floating' ? '1rem' : '0.5rem'})`,
                  })
                  .children(children)
              : null,
          ]
        : [
            h.div
              .key('panel')
              .attrs({
                'data-sidebar': 'panel',
                inert: shown ? undefined : '',
                'aria-hidden': shown ? undefined : 'true',
                'data-offset': sidebar.open
                  ? 'none'
                  : `translateX(${side === 'left' ? '-100%' : '100%'})`,
              })
              .class(
                cn(
                  'absolute inset-y-0 flex h-full flex-col',
                  side === 'left' ? 'left-0' : 'right-0',
                  variant === 'floating' && 'p-2',
                  variant === 'inset' && 'py-2',
                ),
              )
              .style({
                width: sidebar.width,
                transform: sidebar.open
                  ? 'none'
                  : `translateX(${side === 'left' ? '-100%' : '100%'})`,
              })
              .children(
                variant === 'floating' ? inner(cn(container, surface(level))) : inner(''),
                props.rail === false ? null : railHandle(),
              ),
          ],
    );
}

/** SidebarInset: the main column beside the rail (an inset card for the
 * inset variant, through peer-data selectors on the shell). */
export const SidebarInset = <Msg>(h: Html.H<Msg>, look: SidebarLook = {}, className = '') =>
  h.main
    .attr('data-slot', 'sidebar-inset')
    .class(
      cn(
        'relative flex w-full min-w-0 flex-1 flex-col bg-background [--surface:var(--background)]',
        'peer-data-[variant=inset]:m-2 peer-data-[variant=inset]:peer-data-[side=left]:ml-0 peer-data-[variant=inset]:peer-data-[side=right]:mr-0',
        'peer-data-[variant=inset]:peer-data-[state=collapsed]:peer-data-[side=left]:ml-2 peer-data-[variant=inset]:peer-data-[state=collapsed]:peer-data-[side=right]:mr-2',
        'transition-[margin] duration-80',
        'peer-data-[variant=inset]:' + shapeClass(look.radius, 'rounded-xl', 'rounded-3xl'),
        'peer-data-[variant=inset]:bg-surface-2 peer-data-[variant=inset]:[--surface:var(--surface-2)] peer-data-[variant=inset]:shadow-surface-2',
        className,
      ),
    );

export const SidebarHeader = <Msg>(h: Html.H<Msg>, className = '') =>
  h.div.attr('data-sidebar', 'header').class(cn('flex shrink-0 flex-col gap-2 p-2', className));
export const SidebarFooter = <Msg>(h: Html.H<Msg>, className = '') =>
  h.div
    .attr('data-sidebar', 'footer')
    .class(cn('mt-auto flex shrink-0 flex-col gap-2 p-2', className));
export const SidebarSeparator = <Msg>(h: Html.H<Msg>, className = '') =>
  h.div
    .attrs({ 'data-sidebar': 'separator', role: 'separator', 'aria-orientation': 'horizontal' })
    .class(cn('mx-2 h-px shrink-0 bg-border', className));

export interface SidebarTriggerProps extends SidebarLook {
  readonly side?: Side;
  readonly className?: string;
  /** Button's icon-compact step (28px) regardless of the size ladder. */
  readonly iconCompact?: boolean;
  /** Out of the tab order and the accessibility tree (a hidden peek trigger). */
  readonly inert?: boolean;
  /** Tooltip identity when a shell carries more than one trigger. */
  readonly tipKey?: string;
}
/** SidebarTrigger: a ghost icon button toggling the sidebar; its tooltip
 * names the action and shows the key. */
export function SidebarTrigger<Msg>(
  h: Html.H<Msg>,
  sidebar: SidebarParts,
  props: SidebarTriggerProps = {},
) {
  const side = props.side ?? 'left';
  const collapsed = sidebar.isMobile ? !sidebar.openMobile : !sidebar.open;
  const compact = props.iconCompact === true || props.size === 'compact';
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  return Tooltip(h, {
    key: props.tipKey ?? 'sidebar-trigger',
    props: {
      content: `${label} (${shortcutKey(side)})`,
      side: 'bottom',
      radius: props.radius,
    },
    rich: WithShortcut(h, label, shortcutKey(side)),
    trigger: (element) =>
      sidebar
        .trigger(
          element
            .attrs({
              type: 'button',
              'data-sidebar': 'trigger',
              'aria-label': 'Toggle Sidebar',
              'aria-hidden': props.inert ? 'true' : undefined,
              tabindex: props.inert ? '-1' : undefined,
            })
            .class(
              cn(
                sidebarStyle.triggerGlyph,
                'group relative isolate inline-flex items-center justify-center outline-none cursor-pointer select-none whitespace-nowrap disabled:not-aria-busy:opacity-50 disabled:pointer-events-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)] text-muted-foreground hover:text-foreground p-0',
                compact ? 'h-7 w-7' : 'h-9 w-9',
                shapeClass(props.radius, 'rounded-lg', 'rounded-full'),
                props.className,
              ),
            )
            // The button's icon step sizes its glyph: 16px, 14px at icon-compact.
            .style({ '--glyph-size': compact ? '14px' : '16px' }),
        )
        .children(
          h.span
            .attr('aria-hidden', 'true')
            .class(
              'absolute inset-px rounded-[inherit] transition-[box-shadow,background-color] [transition-duration:180ms,80ms] [transition-timing-function:cubic-bezier(0.23,1,0.32,1),ease] group-active:[transition-duration:80ms,80ms] bg-transparent shadow-[0_0_0_1px_transparent] group-hover:bg-hover group-hover:shadow-[0_0_0_1px_var(--hover)] group-active:bg-active group-active:shadow-[0_0_0_0px_var(--active)]',
            ),
          h.span
            .class('relative inline-flex items-center justify-center gap-[inherit]')
            .children(
              h.span
                .class(
                  '[&_svg]:stroke-[1.5] [&_svg]:transition-[stroke-width] [&_svg]:duration-80 group-hover:[&_svg]:stroke-[2]',
                )
                .children(Icon<Msg>(side === 'right' ? 'panel-right' : 'panel-left', props.icons)),
            ),
        ),
  });
}

/** SidebarInput: the rail's search field, on InputGroup's fill ladder. */
export const SidebarInput = <Msg>(h: Html.H<Msg>, look: SidebarLook = {}, className = '') =>
  h.input
    .attr('data-sidebar', 'input')
    .class(
      cn(
        'w-full bg-transparent px-3 text-foreground placeholder:text-muted-foreground outline-none',
        'ring-1 ring-transparent transition-[background-color,box-shadow] duration-80',
        'hover:bg-muted/50 hover:ring-border',
        'focus:bg-card focus:ring-border',
        'focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
        look.size === 'compact'
          ? 'h-7 text-[length:var(--fs-body-compact,12px)] leading-[var(--lh-body-compact,18px)] pointer-coarse:text-[16px]'
          : 'h-8 text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)] pointer-coarse:text-[16px]',
        shapeClass(look.radius, 'rounded-lg', 'rounded-[20px]'),
        className,
      ),
    );

export interface SidebarGroupProps extends SidebarLook {
  /** Collapsible groups keep their open state in the provider by key. */
  readonly key?: string;
  readonly collapsible?: boolean;
  readonly defaultOpen?: boolean;
  readonly label?: string;
  /** Header actions (SidebarGroupAction / SidebarGroupActions) on the label row. */
  readonly actions?: View.Children<unknown, never>;
  /** How many 24px actions the header carries (the label pads past them). */
  readonly actionsCount?: number;
  /** A header action's menu is open: the chevron slot stays shown. */
  readonly actionsOpen?: boolean;
  readonly className?: string;
  /** Extra attributes on the group's root (a demo's measurement hooks). */
  readonly attributes?: Readonly<Record<string, string>>;
}
/** SidebarGroup with its label: collapsible groups turn the label into the
 * toggle and spring everything after it closed (the runtime measures). */
export function SidebarGroup<
  Msg,
  C extends View.Children<Msg>,
  A extends View.Children<Msg> = readonly [],
>(
  h: Html.H<Msg>,
  sidebar: SidebarParts,
  props: Omit<SidebarGroupProps, 'actions'> & { readonly actions?: A },
  children: C,
): View.Content<Msg, Scope.Scope | View.Requirements<C[number]> | View.Requirements<A[number]>> {
  const caption =
    props.size === 'compact'
      ? 'text-[length:var(--fs-caption-compact,11px)] leading-[var(--lh-caption-compact,14px)]'
      : 'text-[length:var(--fs-caption,12px)] leading-[var(--lh-caption,16px)]';
  const item = shapeClass(props.radius, 'rounded-lg', 'rounded-[20px]');
  const key = props.key ?? props.label ?? 'group';
  const collapsible = props.collapsible === true;
  const open = sidebar.groupOpen(key, props.defaultOpen ?? true);
  const contentId = `${sidebar.id}-group-${key.replace(/\W+/g, '-')}`;
  const labelText = h.span.class('min-w-0 truncate').children(props.label ?? '');
  const actionsCount = props.actionsCount ?? props.actions?.length ?? 0;
  if (!collapsible)
    return h.div
      .attrs({ 'data-sidebar': 'group', ...props.attributes })
      .class(cn('relative flex w-full min-w-0 flex-col p-2', props.className))
      .children(
        props.label !== undefined
          ? h.div
              .key('label')
              .attr('data-sidebar', 'group-label')
              .class(
                cn(
                  'flex h-8 shrink-0 items-center gap-2 px-2 text-muted-foreground outline-none',
                  caption,
                ),
              )
              .children(labelText)
          : null,
        ...(props.actions ?? []),
        ...children,
      ) as never;
  return h.div
    .attrs({ 'data-sidebar': 'group', 'data-state': open ? 'open' : 'closed', ...props.attributes })
    .class(cn('relative flex w-full min-w-0 flex-col p-2', props.className))
    .children(
      h.div
        .key('header')
        .attr('data-action-open', props.actionsOpen ? '' : undefined)
        .class('group/group-header w-full')
        .children(
          sidebar
            .groupLabel(
              h.button.key('label').attrs({
                type: 'button',
                'data-sidebar': 'group-label',
                'aria-expanded': `${open}`,
                'aria-controls': contentId,
              }),
              key,
              props.defaultOpen ?? true,
            )
            .style(actionsCount > 0 ? { '--group-actions-pad': `${actionsCount * 28 + 6}px` } : {})
            .class(
              cn(
                'flex h-8 w-full shrink-0 cursor-pointer select-none items-center gap-2 px-2 text-left text-muted-foreground outline-none',
                'transition-colors duration-80 hover:text-muted-foreground',
                actionsCount > 0 && 'pr-[var(--group-actions-pad)]',
                'focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
                item,
                caption,
              ),
            )
            .children(
              labelText,
              h.span
                .class(
                  cn(
                    'ml-auto flex h-6 shrink-0 items-center justify-center overflow-hidden',
                    open
                      ? 'w-0 opacity-0 group-hover/group-header:w-6 group-hover/group-header:opacity-100 group-focus-within/group-header:w-6 group-focus-within/group-header:opacity-100 group-data-[action-open]/group-header:w-6 group-data-[action-open]/group-header:opacity-100 pointer-coarse:w-6 pointer-coarse:opacity-100'
                      : 'w-6 opacity-100',
                  ),
                )
                .children(
                  h.span
                    .class(`inline-flex ${sidebarStyle.chevron}`)
                    .attr('data-open', String(open))
                    .style(glyphSize(props))
                    .children(Icon<Msg>('chevron-right', props.icons)),
                ),
            ),
          ...(props.actions ?? []),
        ),
      h.div
        .key('collapse')
        .id(contentId)
        .attrs({
          'data-sidebar': 'group-collapse',
          'data-open': String(open),
          'aria-hidden': open ? undefined : 'true',
        })
        .class(open ? 'overflow-visible' : 'overflow-hidden')
        .style(open ? { opacity: '1' } : { height: '0px', opacity: '0' })
        .onMount(RunCollapse({}))
        .children(h.div.class('flex w-full min-w-0 flex-col').children(children)),
    ) as never;
}

/** Header glyphs follow the size ladder's icon step: 16px, 14px compact. */
export const glyphSize = (look: SidebarLook) => ({
  '--glyph-size': look.size === 'compact' ? '14px' : '16px',
});

/** SidebarGroupAction: a 24px icon button on the rows' action axis. Inside
 * SidebarGroupActions it sits in the cluster's row instead. Pass the button
 * a tooltip or a dropdown gives, or a plain one. */
export const SidebarGroupAction = <Msg, E extends ButtonElement<Msg>>(
  element: E,
  look: SidebarLook = {},
  inCluster = false,
): E =>
  element
    .attrs({ type: 'button', 'data-sidebar': 'group-action' })
    .class(
      cn(
        inCluster
          ? 'relative flex size-6 items-center justify-center text-muted-foreground outline-none'
          : 'absolute right-3.5 top-3 flex size-6 items-center justify-center text-muted-foreground outline-none',
        'hover:bg-hover hover:text-foreground transition-colors duration-80',
        'focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
        '[&_svg]:size-[var(--icon-size)] [&_svg]:shrink-0 [&_svg]:stroke-[1.5] [&_svg]:transition-[stroke-width] [&_svg]:duration-80 hover:[&_svg]:stroke-[2]',
        shapeClass(look.radius, 'rounded-lg', 'rounded-[20px]'),
      ),
    )
    .style({ '--icon-size': `${look.size === 'compact' ? 14 : 16}px` }) as E;

export const SidebarGroupActions = <Msg>(h: Html.H<Msg>) =>
  h.div
    .attr('data-sidebar', 'group-actions')
    .class('absolute right-3.5 top-2 z-10 flex h-8 items-center gap-1');
export const SidebarGroupContent = <Msg>(h: Html.H<Msg>, className = '') =>
  h.div.attr('data-sidebar', 'group-content').class(cn('w-full', className));

/** SidebarContent: the scrolling middle, a ScrollArea with the scroll
 * divider and fade (a plain overflow column inside the mobile drawer). */
export function SidebarContent<Msg, C extends View.Children<Msg>>(
  h: Html.H<Msg>,
  sidebar: SidebarParts,
  look: SidebarLook,
  children: C,
  className = '',
) {
  if (sidebar.isMobile)
    return h.div
      .class('scroll-divider [--scroll-divider-inset:8px] flex min-h-0 w-full flex-1 flex-col')
      .children(
        h.div
          .attr('data-sidebar', 'content')
          .class(cn('scroll-fade flex min-h-0 w-full flex-1 flex-col overflow-y-auto', className))
          .children(children),
      );
  return ScrollArea(h, {
    children: [
      h.div
        .attr('data-sidebar', 'content')
        .class('flex w-full min-w-0 flex-col')
        .children(children),
    ],
    className: cn('scroll-divider min-h-0 w-full flex-1', className),
    viewportClassName: 'scroll-fade [&>div]:!block [&>div]:!min-w-0',
    radius: look.radius,
  });
}
