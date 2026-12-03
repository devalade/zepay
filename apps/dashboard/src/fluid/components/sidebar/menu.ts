import * as sidebarStyle from './classes';
import { weightClass } from '../icons/classes';
import { Component, Mount, type View } from '@effect/ui';
import type { Html } from '@effect/ui/html';
import type { ButtonElement } from '@effect/ui-kit';
import { Effect, Schema, type Scope } from 'effect';
import { cn } from '../../lib/utils';
import { Icon } from '../icons';
import type { IconName } from '../icons/data';
import { shapeClass } from '../shape';
import { Tooltip } from '../tooltip';
import { mountCollapse, mountMenu } from './behaviour';
import { rowGutter } from './gutter';

export { rowGutter };

/** The menu's fluid hover, keyboard and travelling focus ring. */
export const RunSidebarMenu = Mount.make(
  'RunSidebarMenu',
  { args: { focusRing: Schema.Boolean } },
  (menu: HTMLElement, { focusRing }) =>
    Effect.acquireRelease(
      Effect.sync(() => mountMenu(menu, focusRing)),
      (dispose) => Effect.sync(dispose),
    ).pipe(Effect.andThen(Effect.never), Effect.as(Component.noop)),
);
/** A collapsible body springing between 0 and its measured height. */
export const RunCollapse = Mount.make('RunCollapse', { args: {} }, (body: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => mountCollapse(body)),
    (dispose) => Effect.sync(dispose),
  ).pipe(Effect.andThen(Effect.never), Effect.as(Component.noop)),
);

/** Puts a row's or an action's attributes, class and handler on a button
 * the consumer draws, such as a Dropdown's trigger. */
export type Decorate<Msg> = (element: ButtonElement<Msg>) => ButtonElement<Msg>;

export interface SidebarMenuAction<Msg> {
  readonly icon: IconName;
  readonly label: string;
  /** A tooltip naming the action. */
  readonly tooltip?: string;
  /** Static hover treatment (a pinned spotlight). */
  readonly lit?: boolean;
  /** Pins the action's tooltip open (the spotlight's subject). */
  readonly tooltipOpen?: boolean;
  readonly onClick?: Msg;
  /** Draws the action through the consumer (a dropdown trigger): style the
   * button the consumer has with `decorate`, and add `children`. */
  readonly render?: (
    decorate: Decorate<Msg>,
    children: View.Content<Msg>,
  ) => View.Content<Msg, Scope.Scope>;
  /** The action's menu is open: the row keeps its hover gutter and its
   * actions stay shown. */
  readonly open?: boolean;
}
export interface SidebarMenuRow<Msg> {
  /** Stable row identity. Descendants are scoped by their ancestor keys. */
  readonly key: string;
  readonly label: string;
  readonly icon?: IconName;
  /** Status-dot navigation: active/unread fill the dot, idle rings it. */
  readonly status?: 'active' | 'unread' | 'idle';
  readonly dot?: 'filled' | 'ring';
  readonly active?: boolean;
  readonly size?: 'default' | 'sm' | 'lg';
  readonly href?: string;
  readonly onClick?: Msg;
  readonly badge?: string;
  readonly actions?: readonly SidebarMenuAction<Msg>[];
  readonly actionsOnHover?: boolean;
  /** Content before the label (a workspace tile, an avatar) instead of an icon. */
  readonly leading?: View.Children<Msg, never>;
  /** Content after the label (a chevron). */
  readonly trailing?: View.Children<Msg, never>;
  readonly sub?: { readonly open: boolean; readonly rows: readonly SidebarMenuRow<Msg>[] };
  /** Element content instead of a text label, in the row's flex label span. */
  readonly content?: View.Children<Msg, never>;
  /** Siblings of the button inside the row's <li>, before it. */
  readonly before?: View.Children<Msg, never>;
  readonly className?: string;
  readonly style?: Readonly<Record<string, string>>;
  readonly ariaLabel?: string;
  /** Shows the hover-revealed actions without hover (a pinned spotlight). */
  readonly actionsShown?: boolean;
  /** Draws the row's button through the consumer (a dropdown trigger). */
  readonly renderButton?: (
    decorate: Decorate<Msg>,
    children: View.Children<Msg, never>,
  ) => View.Content<Msg, Scope.Scope>;
}
export interface SidebarMenuProps {
  readonly label?: string;
  readonly className?: string;
  readonly focusRing?: boolean;
  readonly size?: 'default' | 'compact';
  readonly radius?: 'rounded' | 'pill' | 'sharp';
  readonly icons?: string;
}

const { BADGE_TOP, ACTION_TOP, BUTTON_BASE, SUB_BUTTON_BASE, body } = sidebarStyle;
const semibold = "'wght' 550, 'opsz' 18",
  normal = "'wght' 400, 'opsz' 14";

/** SidebarMenu: the list, its hover scope and rows. */
export function SidebarMenu<Msg>(
  h: Html.H<Msg>,
  rows: readonly SidebarMenuRow<Msg>[],
  props: SidebarMenuProps = {},
) {
  const firstActive = rows.some((row) => row.active || row.status === 'active');
  return SidebarMenuList(h, props).children(
    rows.map((row, index) => item(h, row, props, false, index === 0 && !firstActive)),
  );
}
/** The bare SidebarMenu list (for skeleton rows or hand-built items). */
export const SidebarMenuList = <Msg>(h: Html.H<Msg>, props: SidebarMenuProps = {}) =>
  h.ul
    .class(cn(sidebarStyle.menuHover, sidebarStyle.menuList, props.className))
    .attrs({
      'data-sidebar': 'menu',
      'data-sidebar-menu-list': '',
      'data-radius': props.radius ?? 'rounded',
      'aria-label': props.label,
    })
    .onMount(RunSidebarMenu({ focusRing: props.focusRing ?? true }));

function label<Msg>(h: Html.H<Msg>, row: SidebarMenuRow<Msg>, active: boolean, compact: boolean) {
  const text = row.size === 'sm' ? body(true) : body(compact);
  if (row.content)
    return [
      h.span
        .key('label')
        .attr('data-sidebar', 'menu-label-text')
        .class(
          cn(
            'flex min-w-0 flex-1 items-center gap-2 transition-colors duration-80',
            sidebarStyle.labelHover,
            active ? 'text-foreground' : 'text-muted-foreground',
            text,
          ),
        )
        .children(row.content),
    ];
  return [
    h.span
      .key('label')
      .class(cn('inline-grid min-w-0 text-left', text))
      .attr('data-sidebar', 'menu-label')
      .children(
        h.span
          .class(
            'col-start-1 row-start-1 invisible truncate pt-[0.25em] -mt-[0.25em] pb-[0.25em] -mb-[0.25em] [text-box:trim-both_cap_alphabetic]',
          )
          .style({ fontVariationSettings: semibold })
          .attr('aria-hidden', 'true')
          .children(row.label),
        h.span
          .class(
            cn(
              'col-start-1 row-start-1 truncate pt-[0.25em] -mt-[0.25em] pb-[0.25em] -mb-[0.25em] transition-[color,font-variation-settings] duration-80 [text-box:trim-both_cap_alphabetic]',
              sidebarStyle.labelHover,
              active ? 'text-foreground' : 'text-muted-foreground',
            ),
          )
          .attr('data-sidebar', 'menu-label-text')
          .style({ fontVariationSettings: active ? semibold : normal })
          .children(row.label),
      ),
    ...(row.trailing ?? []),
  ];
}

function item<Msg>(
  h: Html.H<Msg>,
  row: SidebarMenuRow<Msg>,
  props: SidebarMenuProps,
  sub: boolean,
  firstStop: boolean,
  path: readonly string[] = [row.key],
): View.Content<Msg, Scope.Scope> {
  type B = ButtonElement<Msg>;
  const compact = props.size === 'compact';
  const active = row.active === true || row.status === 'active';
  const actionCount = row.actions?.length ?? 0;
  const hasBadge = row.badge !== undefined;
  const gutterHover = rowGutter(actionCount, hasBadge);
  const gutterRest = row.actionsOnHover ? rowGutter(0, hasBadge) : gutterHover;
  const radius = shapeClass(props.radius, 'rounded-lg', 'rounded-[20px]');
  const iconSize = compact ? 14 : 16;
  const dot = row.dot ?? (row.status ? (row.status === 'idle' ? 'ring' : 'filled') : undefined);
  const height = sub
    ? row.size === 'sm' || compact
      ? 'h-6'
      : 'h-7'
    : row.size === 'sm'
      ? 'h-7'
      : row.size === 'lg'
        ? 'h-12'
        : compact
          ? 'h-7'
          : 'h-8';
  const leading = row.leading
    ? row.leading
    : row.icon
      ? [
          h.span
            .key('icon')
            .class(
              `${sidebarStyle.rowIcon} ${weightClass.sidebarIcon} shrink-0 inline-flex transition-[color,stroke-width] duration-80`,
            )
            .attr('data-lit', String(active))
            .style({ '--icon-size': `${iconSize}px` })
            .children(Icon<Msg>(row.icon, props.icons)),
        ]
      : dot
        ? [
            h.span
              .key('dot')
              .class('flex shrink-0 items-center justify-center')
              .style({ width: `${iconSize}px`, height: `${iconSize}px` })
              .children(
                h.span
                  .attrs({ 'data-sidebar': 'menu-dot', 'data-dot': dot })
                  .class(
                    cn(
                      sidebarStyle.dotHover,
                      'size-2 rounded-full transition-colors duration-80',
                      dot === 'filled'
                        ? active
                          ? 'bg-foreground/60'
                          : 'bg-muted-foreground/50'
                        : active
                          ? 'border border-foreground/60'
                          : 'border border-muted-foreground/50',
                    ),
                  ),
              ),
          ]
        : [];
  const decorateButton = <E extends B>(element: E): E =>
    element
      .attrs({
        'data-sidebar': sub ? 'menu-sub-button' : 'menu-button',
        'data-size': row.size ?? (sub ? 'md' : 'default'),
        'data-active': active ? 'true' : undefined,
        'aria-current': active ? 'page' : undefined,
        'data-status': row.status,
        tabindex: active || firstStop ? '0' : '-1',
        'aria-label': row.ariaLabel,
      })
      .class(cn(sub ? SUB_BUTTON_BASE : BUTTON_BASE, height, radius, row.className))
      .style({
        '--row-gutter': `${gutterRest}px`,
        '--row-gutter-hover': `${gutterHover}px`,
        ...row.style,
      }) as E;
  const withClick = <E extends B>(element: E): E =>
    (row.onClick !== undefined ? element.on('click', row.onClick) : element) as E;
  const content = [
    ...leading,
    ...label(h, row, active, compact),
    row.status === 'unread' ? h.span.key('unread').class('sr-only').children(', unread') : null,
  ];
  const button = row.renderButton
    ? row.renderButton((element) => withClick(decorateButton(element)), content)
    : row.href !== undefined
      ? withClick(decorateButton(h.a.attr('href', row.href) as unknown as B)).children(content)
      : sub
        ? withClick(decorateButton(h.a as unknown as B)).children(content)
        : withClick(decorateButton(h.button.attr('type', 'button') as B)).children(content);
  const group = sub ? 'menu-sub-item' : 'menu-item';
  const rowHeight = sub
    ? cn(compact ? '[--row-h:24px]' : '[--row-h:28px]', 'has-[>[data-size=sm]]:[--row-h:24px]')
    : cn(
        compact ? '[--row-h:28px]' : '[--row-h:32px]',
        'has-[>[data-size=sm]]:[--row-h:28px] has-[>[data-size=lg]]:[--row-h:48px]',
      );
  const decorateAction =
    (entry: SidebarMenuAction<Msg>, inCluster: boolean) =>
    <E extends B>(element: E): E => {
      const decorated = element
        .attrs({
          'data-sidebar': 'menu-action',
          'aria-label': entry.label,
          'data-show-on-hover': row.actionsOnHover && !inCluster ? '' : undefined,
        })
        .class(
          cn(
            inCluster
              ? 'relative flex size-6 shrink-0 items-center justify-center text-muted-foreground outline-none'
              : 'absolute right-1.5 z-10 flex size-6 items-center justify-center text-muted-foreground outline-none',
            !inCluster && `group-has-[>[data-sidebar=menu-badge]]/${group}:right-8.5`,
            !inCluster && ACTION_TOP,
            'hover:bg-hover hover:text-foreground transition-[color,background-color,opacity] duration-80',
            'focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
            '[&_svg]:size-[var(--icon-size)] [&_svg]:shrink-0 [&_svg]:stroke-[1.5] [&_svg]:transition-[stroke-width] [&_svg]:duration-80 hover:[&_svg]:stroke-[2]',
            radius,
            entry.lit && 'bg-hover text-foreground',
            !inCluster &&
              row.actionsOnHover &&
              (sub
                ? 'opacity-0 group-hover/menu-sub-item:opacity-100 group-focus-within/menu-sub-item:opacity-100 data-[state=open]:opacity-100 aria-expanded:opacity-100'
                : 'opacity-0 peer-hover/menu-button:opacity-100 peer-focus-visible/menu-button:opacity-100 hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 aria-expanded:opacity-100'),
          ),
        )
        .style({ '--icon-size': `${iconSize}px` });
      return (entry.onClick !== undefined ? decorated.on('click', entry.onClick) : decorated) as E;
    };
  const actionButton = (entry: SidebarMenuAction<Msg>, inCluster: boolean, element?: B) => {
    const decorate = decorateAction(entry, inCluster);
    const glyph = Icon<Msg>(entry.icon, props.icons);
    return entry.render
      ? entry.render(decorate, glyph)
      : decorate((element ?? h.button) as B)
          .attr('type', 'button')
          .children(glyph);
  };
  const action = (entry: SidebarMenuAction<Msg>, inCluster: boolean) =>
    entry.tooltip
      ? Tooltip(h, {
          key: `action/${[...path, entry.label].map(encodeURIComponent).join('/')}`,
          props: {
            content: entry.tooltip,
            side: 'top',
            radius: props.radius,
            ...(entry.tooltipOpen ? { forceOpen: true } : {}),
          },
          trigger: (element) => actionButton(entry, inCluster, element),
        })
      : actionButton(entry, inCluster);
  return h.li
    .key(row.key)
    .attrs({
      'data-sidebar': group,
      'data-action-open': row.actions?.some((entry) => entry.open) ? '' : undefined,
    })
    .class(cn(`group/${group} relative`, rowHeight))
    .children(
      ...(row.before ?? []),
      button,
      hasBadge
        ? h.div
            .key('badge')
            .attrs({ 'data-sidebar': 'menu-badge', 'data-lit': String(active) })
            .class(
              cn(
                'pointer-events-none absolute right-2 z-10 flex h-5 min-w-5 items-center justify-center px-1 tabular-nums',
                BADGE_TOP,
                compact
                  ? 'text-[length:var(--fs-micro-compact,10px)] leading-[var(--lh-micro-compact,12px)]'
                  : 'text-[length:var(--fs-micro,11px)] leading-[var(--lh-micro,14px)]',
                'transition-[color,font-variation-settings] duration-80',
                sidebarStyle.labelHover,
                active ? 'text-foreground' : 'text-muted-foreground',
              ),
            )
            .style({ fontVariationSettings: active ? semibold : normal })
            .children(row.badge!)
        : null,
      actionCount === 1 ? action(row.actions![0]!, false) : null,
      actionCount > 1
        ? h.div
            .key('actions')
            .attr('data-sidebar', 'menu-actions')
            .class(
              cn(
                'absolute right-1.5 z-10 flex items-center gap-1',
                `group-has-[>[data-sidebar=menu-badge]]/${group}:right-8.5`,
                ACTION_TOP,
                row.actionsShown
                  ? 'opacity-100'
                  : row.actionsOnHover &&
                      (sub
                        ? 'opacity-0 transition-opacity duration-80 group-hover/menu-sub-item:opacity-100 group-focus-within/menu-sub-item:opacity-100 group-data-[action-open]/menu-sub-item:opacity-100'
                        : 'opacity-0 transition-opacity duration-80 peer-hover/menu-button:opacity-100 peer-focus-visible/menu-button:opacity-100 hover:opacity-100 focus-within:opacity-100 group-data-[action-open]/menu-item:opacity-100'),
              ),
            )
            .children(row.actions!.map((entry) => action(entry, true)))
        : null,
      row.sub
        ? h.div
            .key('sub')
            .attrs({
              'data-slot': 'sidebar-menu-sub-wrapper',
              'data-sidebar': 'group-collapse',
              'data-open': String(row.sub.open),
            })
            .class('overflow-hidden')
            .style(row.sub.open ? { opacity: '1' } : { height: '0px', opacity: '0' })
            .onMount(RunCollapse({}))
            .children(
              h.ul
                .attrs({
                  'data-sidebar': 'menu-sub',
                  'data-state': row.sub.open ? 'open' : 'closed',
                  'aria-hidden': row.sub.open ? undefined : 'true',
                })
                .class(sidebarStyle.subMenu)
                .children(
                  row.sub.rows.map((child) =>
                    item(h, child, props, true, false, [...path, child.key]),
                  ),
                ),
            )
        : null,
    );
}

const SKELETON_WIDTHS = ['62%', '74%', '55%', '82%', '68%'];
/** SidebarMenuSkeleton: a placeholder row (loading state). The width cycles
 * by index so every render agrees. */
export const SidebarMenuSkeleton = <Msg>(
  h: Html.H<Msg>,
  index: number,
  options: { readonly showIcon?: boolean; readonly size?: 'default' | 'compact' } = {},
) =>
  h.div
    .key(`skeleton-${index}`)
    .attr('data-sidebar', 'menu-skeleton')
    .class(cn('flex items-center gap-2 px-2', options.size === 'compact' ? 'h-7' : 'h-8'))
    .children(
      options.showIcon
        ? h.div
            .attr('data-sidebar', 'menu-skeleton-icon')
            .class('size-4 shrink-0 animate-pulse rounded-md bg-hover')
        : null,
      h.div
        .attr('data-sidebar', 'menu-skeleton-text')
        .class('h-4 flex-1 animate-pulse rounded-md bg-hover')
        .style({ maxWidth: SKELETON_WIDTHS[index % SKELETON_WIDTHS.length]! }),
    );
