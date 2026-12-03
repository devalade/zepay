import { Command, Component, Mount, UiSchema, type View } from '@effect/ui';
import { Html } from '@effect/ui/html';
import { Effect, Queue, Schema, Stream, type Scope } from 'effect';
import { Icon } from '../icons';
import { mountScrollButton, mountScroller } from './behaviour';
import * as style from './classes';

const Phase = Schema.Literals([
  'Idle',
  'EnterStart',
  'EnterAnimating',
  'LeaveStart',
  'LeaveAnimating',
]);

export const FluidMessageScrollerProps = Schema.Struct({
  /** Follow new content while the reader is at the end. Defaults to true. */
  autoScroll: Schema.optional(Schema.Boolean),
  /** How much of the previous turn stays visible above an arriving one. */
  peek: Schema.optional(Schema.Number),
});
export const FluidMessageScrollerMessage = UiSchema.TaggedEnum({
  ChangedAtEnd: { atEnd: Schema.Boolean },
  ClickedReturn: {},
  CompletedWaitForPaint: { generation: Schema.Number },
  EndedButtonMotion: { generation: Schema.Number },
});
type FluidMessageScrollerMessage = typeof FluidMessageScrollerMessage.Type;

/** Lets the start phase paint before the animating phase replaces it. */
export const WaitForPaint = Command.make(
  'WaitForPaint',
  { args: { generation: Schema.Number } },
  ({ generation }) =>
    Effect.callback<FluidMessageScrollerMessage>((resume) => {
      const id = requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          resume(Effect.succeed(FluidMessageScrollerMessage.CompletedWaitForPaint({ generation }))),
        ),
      );
      return Effect.sync(() => cancelAnimationFrame(id));
    }),
);

/** Scroll geometry, anchoring and follow; reports whether the reader is at
 * the end. A change of `data-ms-request` scrolls to the end. */
export const TrackScroll = Mount.makeStream('TrackScroll', { args: {} }, (root: HTMLElement) =>
  Stream.callback<boolean>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => mountScroller(root, (atEnd) => Queue.offerUnsafe(queue, atEnd))),
      (cleanup) => Effect.sync(cleanup),
    ),
  ),
);

/** The return button's enter and leave motion; reports the generation it settled. */
export const MoveScrollButton = Mount.makeStream(
  'MoveScrollButton',
  { args: {} },
  (root: HTMLElement) =>
    Stream.callback<number>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() =>
          mountScrollButton(root, (generation) => Queue.offerUnsafe(queue, generation)),
        ),
        (cleanup) => Effect.sync(cleanup),
      ),
    ),
);

/** Owns whether the reader is at the end, the scroll-to-end requests and the
 * return button's presence. The consumer draws the frame and the content. */
export const FluidMessageScroller = Html.component({
  name: 'FluidMessageScroller',
  props: FluidMessageScrollerProps,
  model: Schema.Struct({
    atEnd: Schema.Boolean,
    request: Schema.Number,
    isShowing: Schema.Boolean,
    phase: Phase,
    generation: Schema.Number,
  }),
  message: FluidMessageScrollerMessage,
}).make({
  init: () => ({
    atEnd: true,
    request: 0,
    isShowing: false,
    phase: 'Idle' as const,
    generation: 0,
  }),
  update: ($, message) =>
    FluidMessageScrollerMessage.match(message, {
      ClickedReturn: () => $.evolve({ request: $.model.request + 1 }),
      ChangedAtEnd: ({ atEnd }) => {
        if (atEnd === $.model.atEnd) return $.model;
        const generation = $.model.generation + 1;
        return $.evolve({
          atEnd,
          isShowing: !atEnd,
          phase: atEnd ? 'LeaveStart' : 'EnterStart',
          generation,
        }).run(WaitForPaint.make({ generation }));
      },
      CompletedWaitForPaint: ({ generation }) =>
        generation !== $.model.generation
          ? $.model
          : $.model.phase === 'EnterStart'
            ? $.evolve({ phase: 'EnterAnimating' })
            : $.model.phase === 'LeaveStart'
              ? $.evolve({ phase: 'LeaveAnimating' })
              : $.model,
      EndedButtonMotion: ({ generation }) =>
        generation !== $.model.generation ||
        ($.model.phase !== 'EnterAnimating' && $.model.phase !== 'LeaveAnimating')
          ? $.model
          : $.evolve({ phase: 'Idle' }),
    }),
  parts: (p, model) => {
    const M = FluidMessageScrollerMessage;
    return {
      atEnd: model.atEnd,
      /** The return button is in the page: showing, or still leaving. */
      buttonPresent: model.isShowing || model.phase !== 'Idle',
      root: p.part('div', (b) =>
        b
          .attrs({
            'data-message-scroller': '',
            'data-ms-auto-scroll': String(p.props.autoScroll ?? true),
            'data-ms-peek': String(p.props.peek ?? 16),
            'data-ms-request': String(model.request),
          })
          .onMount(TrackScroll({}).pipe(Mount.map((atEnd) => M.ChangedAtEnd({ atEnd })))),
      ),
      buttonPosition: p.part('div', (b) =>
        b
          .attrs({ 'data-ms-phase': model.phase, 'data-ms-generation': String(model.generation) })
          .onMount(
            MoveScrollButton({}).pipe(
              Mount.map((generation) => M.EndedButtonMotion({ generation })),
            ),
          ),
      ),
      returnButton: p.part('button', (b) => b.on('click', M.ClickedReturn())),
    };
  },
});

export type MessageScrollerParts = Component.Headless.Parts<typeof FluidMessageScroller>;
type Children<Msg> = View.Children<Msg, Scope.Scope>;

export interface ScrollButtonOptions {
  readonly label?: string;
  readonly className?: string;
  readonly size?: 'default' | 'compact';
  readonly icons?: string;
}

/** The return-to-latest button, for placing it yourself. */
export function ScrollButton<Msg>(
  h: Html.H<Msg>,
  scroller: MessageScrollerParts,
  options: ScrollButtonOptions = {},
) {
  if (!scroller.buttonPresent) return null;
  return scroller
    .buttonPosition(h.div)
    .key('return-to-latest')
    .class(style.position)
    .children(
      scroller
        .returnButton(h.button)
        .class(style.button(options.size === 'compact', options.className))
        .attrs({
          type: 'button',
          'aria-label': options.label ?? 'Scroll to latest',
          'data-size': options.size ?? 'default',
        })
        .children(
          Icon<Msg>('arrow-down', options.icons, {
            className: options.size === 'compact' ? 'size-3.5' : 'size-4',
          }),
        ),
    );
}

export function MessageScrollerContent<Msg>(
  h: Html.H<Msg>,
  props: { readonly children: Children<Msg>; readonly className?: string; readonly busy?: boolean },
) {
  return h.div
    .key('message-content')
    .class(style.cn(style.column, props.className))
    .attrs({
      'data-ms-content': '',
      role: 'log',
      'aria-busy': props.busy === undefined ? undefined : `${props.busy}`,
    })
    .children(props.children);
}

export function MessageScrollerItem<Msg>(
  h: Html.H<Msg>,
  props: {
    readonly children: Children<Msg>;
    readonly className?: string;
    /** An arriving user turn glides under the top edge; rows present at mount are history. */
    readonly anchor?: boolean;
    readonly key?: string;
  },
) {
  const item = h.div
    .class(style.cn(style.column, props.className))
    .attr('data-ms-anchor', String(!!props.anchor));
  return (props.key ? item.key(props.key) : item).children(props.children);
}

export interface MessageScrollerOptions<Msg> extends ScrollButtonOptions {
  readonly key?: string;
  readonly id: string;
  readonly autoScroll?: boolean;
  readonly peek?: number;
  readonly label?: string;
  readonly viewportClassName?: string;
  readonly children: Children<Msg>;
  readonly showButton?: boolean;
  readonly buttonLabel?: string;
  /** The return button's class, as `className` is the frame's. */
  readonly buttonClassName?: string;
}

/** A conversation viewport that follows new turns while the reader is at
 * the end and offers a way back when they scroll up. */
export function MessageScroller<Msg>(h: Html.H<Msg>, options: MessageScrollerOptions<Msg>) {
  return FluidMessageScroller(h, {
    key: options.key,
    props: { autoScroll: options.autoScroll, peek: options.peek },
    view: (scroller) =>
      scroller
        .root(h.div)
        .id(options.id)
        .class(style.cn(style.root, options.className))
        .children(
          h.div
            .key('viewport')
            .class(style.cn(style.viewport, options.viewportClassName))
            .attrs({
              'data-ms-viewport': '',
              role: 'region',
              'aria-label': options.label ?? 'Conversation',
              tabindex: '0',
            })
            .children(
              options.children,
              options.showButton
                ? ScrollButton(h, scroller, {
                    label: options.buttonLabel,
                    className: options.buttonClassName,
                    size: options.size,
                    icons: options.icons,
                  })
                : null,
              h.div
                .key('spacer')
                .class(style.spacer)
                .attrs({ 'data-ms-spacer': '', 'aria-hidden': 'true' }),
            ),
        ),
  });
}
