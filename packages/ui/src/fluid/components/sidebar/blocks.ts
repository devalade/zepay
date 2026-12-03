import * as sidebarStyle from './classes';
import { Component, Mount, type View } from '@effect/ui';
import type { Scope } from 'effect';
import type { Html } from '@effect/ui/html';
import { Effect } from 'effect';
import { cn } from '../../lib/utils';
import { Icon } from '../icons';
import type { IconName } from '../icons/data';
import { KeyCaps } from '../key-cap';
import { shapeClass } from '../shape';
import { mountCalloutStack } from './behaviour';
import {
  SidebarInput,
  SidebarTrigger,
  glyphSize,
  type SidebarLook,
  type SidebarParts,
} from './index';
import { SidebarMenu, type Decorate } from './menu';

export { CALLOUT_STACK, meshAt, stackCards } from './callout-data';

/* Upstream's sidebar blocks: the workspace header (tile, name and switcher
 * chevron, with the peek trigger tucked under the tile), the search field,
 * the user footer and the inset topbar. Class strings are the registry's. */
const semibold = "'wght' 550, 'opsz' 18";

export const WorkspaceTile = <Msg>(
  h: Html.H<Msg>,
  letter: string | View.Content<Msg, never>,
  look: SidebarLook = {},
  className = '',
) =>
  h.span
    .attrs({ 'data-sidebar': 'workspace-tile', 'data-radius': look.radius ?? 'rounded' })
    .class(
      cn(
        'flex size-5 shrink-0 items-center justify-center bg-foreground text-[length:var(--fs-micro-compact,10px)] leading-[var(--lh-micro-compact,12px)] text-background',
        shapeClass(look.radius, 'rounded-md', 'rounded-full'),
        className,
      ),
    )
    .style({ fontVariationSettings: semibold })
    .children(letter);

export interface WorkspaceHeaderProps<Msg> extends SidebarLook {
  readonly name: string | View.Content<Msg, never>;
  readonly checkedIndex?: number;
  readonly tile: View.Content<Msg, never>;
  /** The switcher: the row becomes a menu button with a chevron. */
  readonly menu?: {
    readonly onClick?: Msg;
    /** The switcher's dropdown, given the row's button to draw as its trigger. */
    readonly render?: (
      decorate: Decorate<Msg>,
      children: View.Children<Msg, never>,
      checkedIndex?: number,
    ) => View.Content<Msg, Scope.Scope>;
  };
}
/** The header's brand row. While the collapsed rail peeks, the tile fades
 * out and the sidebar trigger fades in under it. */
export function WorkspaceHeader<Msg>(
  h: Html.H<Msg>,
  sidebar: SidebarParts,
  props: WorkspaceHeaderProps<Msg>,
) {
  const peeking = sidebar.isPeeking;
  const look = { size: props.size, radius: props.radius, icons: props.icons };
  const tileSlot = h.span
    .key('tile')
    .attr('aria-hidden', 'true')
    .class(
      cn(
        'pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 transition-opacity duration-80',
        peeking ? 'opacity-0' : 'opacity-100',
      ),
    )
    .children(props.tile);
  const fade = cn(
    '[&>span:first-child]:hidden [&_svg]:size-4 transition-opacity duration-80',
    peeking ? 'opacity-100' : 'pointer-events-none opacity-0',
  );
  const name = h.span
    .key('name')
    .class(
      'min-w-0 truncate text-[length:var(--fs-body,13px)] leading-[var(--lh-body,20px)] text-foreground',
    )
    .style({ fontVariationSettings: semibold })
    .children(props.name);
  const peekTrigger = (className: string) =>
    SidebarTrigger(h, sidebar, {
      ...look,
      className: `${className} ${fade}`,
      iconCompact: true,
      inert: !peeking,
      tipKey: 'peek-trigger',
    });
  if (!props.menu)
    return h.div
      .class('relative flex h-8 items-center pl-8 pr-2')
      .children(peekTrigger('absolute left-1 top-1/2 -translate-y-1/2'), tileSlot, name);
  const switcher = props.menu;
  return SidebarMenu(
    h,
    [
      {
        key: 'workspace',
        label: typeof props.name === 'string' ? props.name : 'Workspace',
        ariaLabel: 'Switch workspace',
        className: 'pl-8',
        before: [peekTrigger('absolute left-1 top-1/2 z-20 -translate-y-1/2')],
        content: [
          tileSlot,
          name,
          h.span
            .key('chevron')
            .class(`ml-auto inline-flex @max-[7rem]:hidden ${sidebarStyle.glyph}`)
            .style(glyphSize(look))
            .children(Icon<Msg>('chevron-down', props.icons)),
        ],
        ...(switcher.onClick !== undefined ? { onClick: switcher.onClick } : {}),
        renderButton: (decorate, children) => {
          const popup = (element: Parameters<Decorate<Msg>>[0]) =>
            decorate(element).attr('aria-haspopup', 'menu');
          return switcher.render
            ? switcher.render(popup, children, props.checkedIndex)
            : popup(h.button as never)
                .attrs({ type: 'button', 'aria-expanded': 'false' })
                .children(children);
        },
      },
    ],
    { ...look, label: 'Workspace', className: '@container' },
  );
}

/** The header's search row: an inset-ladder field with a leading glyph and
 * a shortcut chip that shows on hover or focus. */
export function SearchField<Msg>(
  h: Html.H<Msg>,
  props: SidebarLook & {
    readonly placeholder?: string;
    readonly shortcut?: string | null;
    readonly input?: (field: ReturnType<typeof SidebarInput<Msg>>) => View.Content<Msg, never>;
  } = {},
) {
  const shortcut = props.shortcut === undefined ? '⌘K' : props.shortcut;
  const field = SidebarInput(h, props, 'pl-8 pr-12').attrs({
    placeholder: props.placeholder ?? 'Search…',
    'aria-label': 'Search',
  });
  return h.div.class('group/search relative').children(
    h.span
      .class(
        `pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground ${sidebarStyle.glyph}`,
      )
      .style(glyphSize(props))
      .children(Icon<Msg>('search', props.icons)),
    props.input ? props.input(field) : field,
    shortcut
      ? KeyCaps(h, {
          keys: shortcut,
          className:
            'pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 opacity-0 transition-opacity duration-80 group-hover/search:opacity-100 group-focus-within/search:opacity-100',
        })
      : null,
  );
}

/** The footer's user row: avatar, name and an up-down chevron. */
export function UserFooter<Msg>(
  h: Html.H<Msg>,
  props: SidebarLook & {
    readonly name?: string | View.Content<Msg, never>;
    readonly avatar?: string | View.Content<Msg, never>;
    readonly disabled?: boolean;
    readonly className?: string;
    readonly menu?: (
      decorate: Decorate<Msg>,
      children: View.Children<Msg, never>,
    ) => View.Content<Msg, Scope.Scope>;
    readonly onClick?: Msg;
    /** The user menu, given the row's button to draw as its trigger. */
    readonly render?: (
      decorate: Decorate<Msg>,
      children: View.Children<Msg, never>,
    ) => View.Content<Msg, Scope.Scope>;
  } = {},
) {
  const name = props.name ?? 'Micka Touillaud';
  const render = props.menu ?? props.render;
  return SidebarMenu(
    h,
    [
      {
        key: 'user',
        label: typeof name === 'string' ? name : 'User',
        ariaLabel: 'Open user menu',
        ...(props.onClick !== undefined ? { onClick: props.onClick } : {}),
        renderButton: (decorate, children) => {
          const popup = (element: Parameters<Decorate<Msg>>[0]) =>
            decorate(element).attr('aria-haspopup', 'menu');
          return render
            ? render(popup, children)
            : popup(h.button as never)
                .attrs({
                  type: 'button',
                  'aria-expanded': 'false',
                  disabled: props.disabled ? '' : undefined,
                })
                .children(children);
        },
        content: [
          typeof props.avatar === 'string' || props.avatar === undefined
            ? h.img.key('avatar').attrs({
                src: props.avatar ?? '/micka-48.webp',
                ...(props.avatar === undefined
                  ? { srcset: '/micka-32.webp 1x, /micka-48.webp 2x' }
                  : {}),
                alt: '',
                width: '20',
                height: '20',
                'data-guide-img': 'true',
                class:
                  '-ml-0.5 -mr-0.5 size-5 shrink-0 rounded-full outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10',
              })
            : h.span
                .key('avatar')
                .class('-ml-0.5 -mr-0.5 flex size-5 shrink-0 items-center justify-center')
                .children(props.avatar),
          h.span.key('name').class('min-w-0 truncate text-[13px] text-foreground').children(name),
          h.span
            .key('chevrons')
            .attr('data-guide', 'true')
            .class(
              `ml-auto -mr-0.5 flex size-6 shrink-0 items-center justify-center ${sidebarStyle.glyph}`,
            )
            .children(Icon<Msg>('chevrons-up-down', props.icons)),
        ],
      },
    ],
    {
      size: props.size,
      radius: props.radius,
      icons: props.icons,
      label: 'User',
      className: props.className,
    },
  );
}

/** The inset's topbar: the sidebar trigger (faded out while peeking) and a
 * caption. Chain the caption on as its children. */
export const InsetTopbar = <Msg>(
  h: Html.H<Msg>,
  sidebar: SidebarParts,
  look: SidebarLook = {},
  className = '',
  children?: View.Children<Msg, never>,
) =>
  h.header.class(cn('flex h-12 shrink-0 items-center gap-2 px-1.5', className)).children(
    SidebarTrigger(h, sidebar, {
      ...look,
      className: `transition-opacity delay-200 duration-160 ${sidebar.isPeeking ? 'opacity-0' : 'opacity-100'}`,
    }),
    children,
  );

const GHOST =
  'group relative isolate inline-flex items-center justify-center outline-none cursor-pointer select-none whitespace-nowrap transition-colors duration-80 disabled:not-aria-busy:opacity-50 disabled:pointer-events-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)] text-muted-foreground hover:text-foreground p-0';
const GHOST_FILL =
  'absolute inset-px rounded-[inherit] transition-[box-shadow,background-color] [transition-duration:180ms,80ms] [transition-timing-function:cubic-bezier(0.23,1,0.32,1),ease] group-active:[transition-duration:80ms,80ms] bg-transparent shadow-[0_0_0_1px_transparent] group-hover:bg-hover group-hover:shadow-[0_0_0_1px_var(--hover)] group-active:bg-active group-active:shadow-[0_0_0_0px_var(--active)]';
/** Upstream's ghost icon-compact Button at 24px (the header and footer
 * clusters' size-6 icon buttons), on the button the caller passes. */
export const IconButton = <Msg, E extends Parameters<Decorate<Msg>>[0]>(
  h: Html.H<Msg>,
  element: E,
  props: SidebarLook & { readonly label: string; readonly icon: IconName },
) =>
  element
    .attrs({ type: 'button', 'aria-label': props.label })
    .class(
      cn(
        GHOST,
        '[&_svg]:h-3.5 [&_svg]:w-3.5',
        shapeClass(props.radius, 'rounded-lg', 'rounded-full'),
        'size-6 shrink-0',
      ),
    )
    .children(
      h.span.attr('aria-hidden', 'true').class(GHOST_FILL),
      h.span
        .class('relative inline-flex items-center justify-center gap-[inherit]')
        .children(
          h.span
            .class(
              '[&_svg]:stroke-[1.5] [&_svg]:transition-[stroke-width] [&_svg]:duration-80 group-hover:[&_svg]:stroke-[2]',
            )
            .children(Icon<Msg>(props.icon, props.icons)),
        ),
    );

/** The anchored footer callout: a compact link card one surface above the
 * rail, rising another on hover, with a hover-revealed dismiss. "inline"
 * leads with an icon tile on one row; "banner" leads with an image. */
export interface CalloutProps<Msg> extends SidebarLook {
  readonly variant?: 'inline' | 'banner';
  readonly title: string;
  readonly description: string;
  readonly media: IconName;
  /** The inline tile's tint classes (the stacked pile's brand ladder). */
  readonly mediaClass?: string;
  readonly image?: string;
  readonly label: string;
  readonly href: string;
  readonly surfaceLevel?: number;
  /** Extra card classes (the pile drops the card's 60px floor). */
  readonly className?: string;
  readonly onDismiss?: Msg;
}
export function Callout<Msg>(h: Html.H<Msg>, props: CalloutProps<Msg>) {
  const banner = props.variant === 'banner';
  const level = Math.min((props.surfaceLevel ?? 1) + 1, 8);
  const surface = `${shapeClass(props.radius, 'rounded-xl', 'rounded-3xl')} overflow-hidden transition-[background-color,box-shadow] duration-80 bg-surface-${level} hover:bg-surface-${Math.min(level + 1, 8)} shadow-[var(--shadow-2-inset)] hover:shadow-[var(--shadow-3-inset)]`;
  const trim = banner ? '' : ' [text-box:trim-both_cap_alphabetic]';
  const dismiss = h.button
    .key('dismiss')
    .attrs({ type: 'button', 'aria-label': 'Dismiss' })
    .class(
      cn(
        'absolute right-2 top-2 z-30 flex h-7 w-7 items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
        banner ? 'bg-card/70 backdrop-blur-sm hover:bg-card' : 'hover:bg-hover',
        'pointer-events-none opacity-0 transition-opacity duration-80 group-hover/card:pointer-events-auto group-hover/card:opacity-100 group-focus-within/card:pointer-events-auto group-focus-within/card:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100',
        shapeClass(props.radius, 'rounded-lg', 'rounded-full'),
        `${sidebarStyle.glyph}`,
      ),
    )
    .children(Icon<Msg>('x', props.icons));
  const card = h.div
    .attrs({ 'data-slot': 'card', 'data-orientation': banner ? 'card' : 'inline' })
    .class(
      cn(
        banner
          ? 'group/card relative z-10 min-w-0 flex flex-col pb-3'
          : 'group/card relative z-10 min-w-0 flex flex-row items-center gap-2.5 [&:hover_[data-slot=card-header]]:pr-10 [&:focus-within_[data-slot=card-header]]:pr-10',
        surface,
        banner ? props.className : cn('min-h-0 pl-2.5', props.className),
      ),
    )
    .children(
      h.a
        .key('link')
        .attrs({ 'aria-label': props.label, href: props.href })
        .class(
          'absolute inset-0 z-20 outline-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)] rounded-[inherit]',
        ),
      banner
        ? h.img
            .key('image')
            .attrs({ src: props.image ?? '', alt: '', 'data-slot': 'card-image' })
            .class(
              'object-cover rounded-[2px] outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10 w-full aspect-[2/1] max-h-28',
            )
        : h.span
            .key('media')
            .attr('data-slot', 'card-media')
            .class(
              cn(
                `inline-flex items-center justify-center shrink-0 size-8 ${sidebarStyle.calloutMedia}`,
                shapeClass(props.radius, 'rounded-lg', 'rounded-full'),
                props.mediaClass ?? 'bg-hover',
              ),
            )
            .children(Icon<Msg>(props.media, props.icons)),
      h.div
        .key('header')
        .attr('data-slot', 'card-header')
        .class(
          cn(
            'grid auto-rows-min items-start has-data-[slot=card-action]:grid-cols-[1fr_auto]',
            banner ? 'px-3 gap-0 pt-3' : 'min-w-0 flex-1 gap-[2px] py-3',
          ),
        )
        .children(
          h.span
            .attr('data-slot', 'card-title')
            .class(
              'inline-grid grid-cols-[minmax(0,1fr)] text-[length:var(--fs-subtitle-compact,13px)] leading-[var(--lh-subtitle-compact,18px)] truncate',
            )
            .children(
              h.span
                .attr('aria-hidden', 'true')
                .class(
                  `col-start-1 row-start-1 invisible min-w-0 overflow-x-clip text-ellipsis${trim}`,
                )
                .style({ fontVariationSettings: semibold })
                .children(props.title),
              h.span
                .class(
                  `col-start-1 row-start-1 min-w-0 overflow-x-clip text-ellipsis text-foreground transition-[font-variation-settings] duration-80${trim}`,
                )
                .style({ fontVariationSettings: "'wght' 400, 'opsz' 14" })
                .children(props.title),
            ),
          h.p
            .attr('data-slot', 'card-description')
            .class(
              'text-muted-foreground truncate text-[length:var(--fs-caption,12px)] leading-[var(--lh-caption,16px)]',
            )
            .children(props.description),
        ),
      props.onDismiss !== undefined ? dismiss.on('click', props.onDismiss) : dismiss,
    );
  return banner
    ? card
    : h.div
        .class('relative grid gap-0')
        .style({ gridTemplateColumns: 'repeat(1, minmax(0, 1fr))' })
        .attrs({ 'data-slot': 'card-group', 'data-orientation': 'inline' })
        .children(card);
}

/** The pile's layout, exits and fan-out. */
export const RunCalloutStack = Mount.make('RunCalloutStack', { args: {} }, (stack: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => mountCalloutStack(stack)),
    (dispose) => Effect.sync(dispose),
  ).pipe(Effect.andThen(Effect.never), Effect.as(Component.noop)),
);
/** A sonner-style pile of callouts (the queued-message stack's geometry):
 * cards peek 12px apiece behind the front one, a 5% scale step each, two
 * peeks at most; the inline pile fans out under the pointer. The runtime
 * measures the front card and lays the pile out. */
export const CalloutStack = <Msg>(
  h: Html.H<Msg>,
  props: SidebarLook & {
    readonly variant: 'inline' | 'banner';
    readonly cards: readonly (CalloutProps<Msg> & { readonly key: string })[];
  },
) =>
  h.div
    .class('relative')
    .attrs({
      'data-sidebar': 'callout-stack',
      'data-variant': props.variant,
      'data-count': String(props.cards.length),
    })
    .onMount(RunCalloutStack({}))
    .children(
      props.cards.map((card, index) =>
        h.div
          .key(card.key)
          .attr('data-callout', card.key)
          .class('absolute inset-x-0 bottom-0')
          .style({ transformOrigin: 'bottom center', zIndex: String(100 - index) })
          .children(
            Callout(h, {
              ...card,
              size: props.size,
              radius: props.radius,
              icons: props.icons,
              variant: props.variant,
              className: cn('min-h-0', card.className),
            }),
          ),
      ),
    );
