import { weightClass } from '../icons/classes';
import { Component, Mount, type View } from '@effect/ui';
import type { Html } from '@effect/ui/html';
import { Effect, Schema, type Scope } from 'effect';
import { Badge, type Color } from '../badge';
import { domMount } from '../dom-mount';
import { Icon } from '../icons';
import type { IconName } from '../icons/catalog';
import { mountThinkingPanel } from './collapse';
import { mountThinkingEntrance } from './entrance';
import { mountThinkingTrigger } from './trigger';
import * as style from './classes';

export type StepStatus = 'complete' | 'active' | 'pending' | 'upcoming' | 'error';
type Children<Msg> = View.Children<Msg, Scope.Scope>;
/** How a disclosure asks to open or close: a message for its parent, or a
 * button part of a headless owner. */
interface Toggle<Msg> {
  readonly onOpenChange?: (open: boolean) => Msg;
  readonly trigger?: View.Part<'button', []>;
}

/** Springs the panel's height; it hides only after the close settles. */
export const ThinkingPanelMotion = domMount('ThinkingPanelMotion', mountThinkingPanel);
/** Chevron rotation and the trigger's hover highlight. */
export const ThinkingTriggerMotion = domMount('ThinkingTriggerMotion', mountThinkingTrigger);
/** Staggered entrance for steps, sources and images. */
export const ThinkingEntrance = Mount.make(
  'ThinkingEntrance',
  { args: { kind: Schema.Literals(['step', 'source', 'image']), delay: Schema.Number } },
  (root: HTMLElement, { kind, delay }) =>
    Effect.acquireRelease(
      Effect.sync(() => mountThinkingEntrance(root, kind, delay)),
      (cleanup) => Effect.sync(cleanup),
    ).pipe(Effect.andThen(Effect.never), Effect.as(Component.noop)),
);

export interface ThinkingHeaderProps<Msg> extends Toggle<Msg> {
  readonly id: string;
  readonly open: boolean;
  readonly running?: boolean;
  readonly meta?: Children<Msg>;
  readonly children?: Children<Msg>;
  readonly icons?: string;
}

/** The disclosure trigger: a native button that owns aria-expanded and,
 * because the panel stays in the page, an aria-controls that always holds. */
export function ThinkingHeader<Msg>(h: Html.H<Msg>, props: ThinkingHeaderProps<Msg>) {
  const label = props.children ?? ['Thinking'];
  const button = h.button
    .id(`${props.id}-button`)
    .attr('data-slot', 'thinking-trigger')
    .class(style.trigger)
    .attrs({
      type: 'button',
      tabindex: '0',
      'aria-expanded': `${props.open}`,
      'aria-controls': `${props.id}-panel`,
      'data-open': String(props.open),
    });
  const toggle = props.trigger
    ? props.trigger(button)
    : props.onOpenChange
      ? button.on('click', props.onOpenChange(!props.open))
      : button;
  return h.div
    .attr('data-slot', 'thinking-trigger-wrap')
    .class(style.triggerWrap)
    .onMount(ThinkingTriggerMotion({}))
    .children(
      h.span
        .attr('data-slot', 'thinking-trigger-highlight')
        .class(style.triggerHighlight)
        .attr('aria-hidden', 'true'),
      toggle.children(
        h.span
          .key('label')
          .attr('data-slot', 'thinking-trigger-label')
          .class(style.triggerLabel)
          .children(
            h.span
              .attr('data-slot', 'thinking-trigger-reserve')
              .class(style.triggerReserve)
              .attr('aria-hidden', 'true')
              .children(label),
            h.span
              .attr('data-slot', 'thinking-trigger-text')
              .class(style.triggerText(props.running))
              .children(label),
          ),
        props.meta === undefined
          ? null
          : h.span
              .key('meta')
              .attr('data-slot', 'thinking-trigger-meta')
              .class(style.triggerMeta)
              .children(props.meta),
        h.span
          .key('chevron')
          .attr('data-slot', 'thinking-chevron')
          .class(`${style.chevron} ${weightClass.thinkingChevron}`)
          .attr('aria-hidden', 'true')
          .children(Icon<Msg>('chevron-right', props.icons)),
      ),
    );
}

function Panel<Msg>(h: Html.H<Msg>, id: string, open: boolean, children: Children<Msg>) {
  return h.div
    .id(`${id}-panel`)
    .attr('data-slot', 'thinking-panel')
    .class(style.panel)
    .attr('data-open', String(open))
    .onMount(ThinkingPanelMotion({}))
    .children(
      h.div
        .attr('data-slot', 'thinking-panel-clip')
        .class(style.panelClip)
        .children(
          h.div
            .attr('data-slot', 'thinking-panel-inner')
            .class(style.panelInner)
            .children(children),
        ),
    );
}

export const ThinkingContent = <Msg>(h: Html.H<Msg>, children: Children<Msg>) =>
  h.div.attr('data-slot', 'thinking-content').class(style.content).children(children);

/** Open follows the parent's choice, then running, then defaultOpen. */
export const resolveOpen = (props: {
  readonly open?: boolean;
  readonly running?: boolean;
  readonly defaultOpen?: boolean;
}): boolean => props.open ?? props.running ?? props.defaultOpen ?? true;

export interface ThinkingStepsProps<Msg> extends Toggle<Msg> {
  readonly id: string;
  /** A parent-owned reader choice. Omit to follow running, then defaultOpen. */
  readonly open?: boolean;
  readonly defaultOpen?: boolean;
  readonly running?: boolean;
  readonly meta?: Children<Msg>;
  readonly header?: Children<Msg>;
  readonly children: Children<Msg>;
  readonly size?: 'default' | 'compact';
  readonly radius?: 'rounded' | 'pill' | 'sharp';
  readonly icons?: string;
}

export function ThinkingSteps<Msg>(h: Html.H<Msg>, props: ThinkingStepsProps<Msg>) {
  const open = resolveOpen(props);
  return h.div
    .attr('data-slot', 'thinking-steps')
    .class(style.root)
    .attrs({ 'data-size': props.size ?? 'default', 'data-radius': props.radius ?? 'rounded' })
    .children(
      ThinkingHeader(h, {
        id: props.id,
        open,
        onOpenChange: props.onOpenChange,
        trigger: props.trigger,
        running: props.running,
        meta: props.meta,
        children: props.header,
        icons: props.icons,
      }),
      Panel(h, props.id, open, [ThinkingContent(h, props.children)]),
    );
}

export interface ThinkingStepProps<Msg> {
  readonly key?: string;
  readonly icon?: IconName;
  readonly icons?: string;
  readonly showIcon?: boolean;
  readonly label: string;
  readonly description?: string;
  readonly meta?: Children<Msg>;
  /** Only http(s) addresses and single-slash site paths become links. */
  readonly href?: string;
  readonly status?: StepStatus;
  readonly delay?: number;
  readonly isLast?: boolean;
  readonly children?: Children<Msg>;
}

export function ThinkingStep<Msg>(h: Html.H<Msg>, props: ThinkingStepProps<Msg>) {
  if (props.status === 'pending') return null;
  const active = props.status === 'active';
  const href = props.href && /^(https?:\/\/|\/(?!\/))/i.test(props.href) ? props.href : undefined;
  const labelClass = style.stepLabel(props.status, href);
  const label = [props.label, active ? '…' : null];
  const root = h.div
    .attr('data-slot', 'thinking-step')
    .class(style.step)
    .attr('data-status', props.status ?? 'complete');
  return (props.key ? root.key(props.key) : root)
    .onMount(ThinkingEntrance({ kind: 'step', delay: props.delay ?? 0.08 }))
    .children(
      h.div.attr('data-slot', 'thinking-step-inner').children(
        h.div
          .attr('data-slot', 'thinking-step-row')
          .class(style.stepRow)
          .children(
            h.div
              .attr('data-slot', 'thinking-step-icon-column')
              .class(style.stepIconColumn)
              .children(
                h.div
                  .attr('data-slot', 'thinking-step-icon')
                  .class(style.stepIcon(props.status))
                  .children(
                    props.showIcon === false
                      ? h.span
                          .attr('data-slot', 'thinking-dot')
                          .class(style.dot)
                          .attr('aria-hidden', 'true')
                          .children(h.span.class(style.dotInner))
                      : Icon<Msg>(props.icon ?? 'dot', props.icons),
                  ),
                props.isLast
                  ? null
                  : h.div
                      .attr('data-slot', 'thinking-connector')
                      .class(style.connector)
                      .attr('aria-hidden', 'true'),
              ),
            h.div
              .attr('data-slot', 'thinking-step-copy')
              .class(style.stepCopy)
              .children(
                h.span
                  .attr('data-slot', 'thinking-step-heading')
                  .class(style.stepHeading)
                  .children(
                    href
                      ? h.a
                          .key('link')
                          .attr('data-slot', 'thinking-step-label')
                          .class(labelClass)
                          .attrs({ href, target: '_blank', rel: 'noreferrer' })
                          .children(
                            label,
                            h.span.class('sr-only').children(' (opens in a new tab)'),
                          )
                      : h.span
                          .key('label')
                          .attr('data-slot', 'thinking-step-label')
                          .class(labelClass)
                          .children(label),
                    props.meta === undefined
                      ? null
                      : h.span
                          .key('meta')
                          .attr('data-slot', 'thinking-step-meta')
                          .class(style.stepMeta)
                          .children(props.meta),
                  ),
                props.description
                  ? h.span
                      .key('description')
                      .attr('data-slot', 'thinking-step-description')
                      .class(style.stepDescription)
                      .children(props.description)
                  : null,
                props.children ?? [],
              ),
          ),
      ),
    );
}

export interface ThinkingDetailsProps<Msg> extends Toggle<Msg> {
  readonly id: string;
  /** Starts closed by reference default. Independent of the root. */
  readonly open: boolean;
  readonly summary: string;
  readonly details?: readonly string[];
  readonly children?: Children<Msg>;
  readonly icons?: string;
}

export function ThinkingDetails<Msg>(h: Html.H<Msg>, props: ThinkingDetailsProps<Msg>) {
  return h.div
    .attr('data-slot', 'thinking-details')
    .class(style.details)
    .children(
      ThinkingHeader(h, {
        id: props.id,
        open: props.open,
        onOpenChange: props.onOpenChange,
        trigger: props.trigger,
        children: [props.summary],
        icons: props.icons,
      }),
      Panel(h, props.id, props.open, [
        h.div
          .attr('data-slot', 'thinking-detail-lines')
          .class(style.detailLines)
          .children(
            (props.details ?? []).map((text, index) =>
              h.span
                .key(`line-${index}`)
                .attr('data-slot', 'thinking-detail-line')
                .class(style.detailLine)
                .children(text),
            ),
            props.children ?? [],
          ),
      ]),
    );
}

export const ThinkingSources = <Msg>(h: Html.H<Msg>, children: Children<Msg>) =>
  h.div.attr('data-slot', 'thinking-sources').class(style.sources).children(children);

export function ThinkingSource<Msg>(
  h: Html.H<Msg>,
  props: { readonly color?: Color; readonly delay?: number; readonly children: Children<Msg> },
) {
  return h.span
    .attr('data-slot', 'thinking-source')
    .class(style.source)
    .onMount(ThinkingEntrance({ kind: 'source', delay: props.delay ?? 0 }))
    .children(
      Badge(h, {
        className: style.item,
        variant: 'solid',
        size: 'sm',
        color: props.color ?? 'gray',
        children: props.children,
      }),
    );
}

export function ThinkingImage<Msg>(
  h: Html.H<Msg>,
  props: {
    readonly src: string;
    readonly alt?: string;
    readonly caption?: string;
    readonly delay?: number;
  },
) {
  return h.div
    .attr('data-slot', 'thinking-image')
    .class(style.image)
    .onMount(ThinkingEntrance({ kind: 'image', delay: props.delay ?? 0 }))
    .children(
      h.img.class(style.photo).attrs({ src: props.src, alt: props.alt ?? '' }),
      props.caption
        ? h.span
            .attr('data-slot', 'thinking-image-caption')
            .class(style.imageCaption)
            .children(props.caption)
        : null,
    );
}
