import { Mount, UiSchema } from '@effect/ui';
import { Html } from '@effect/ui/html';
import { Effect, Queue, Schema, Stream } from 'effect';
import { FileThumbnail } from '../file-thumbnail';
import { Icon } from '../icons';
import type { IconName } from '../icons/catalog';
import { QueuedMessage } from '../input-message/queued';
import { shapeRadius } from '../shape';
import { Tooltip } from '../tooltip';
import { mountQueuedStack } from './behaviour';
import * as style from './classes';

export const cardHeight = (size: 'default' | 'compact' = 'default') =>
  size === 'compact' ? 38 : 44;
const peek = 12;
const maxPeek = 2;
/** The collapsed pile's height: consumers reserve transcript padding with it. */
export const collapsedHeight = (count: number, size: 'default' | 'compact' = 'default') =>
  cardHeight(size) + Math.min(Math.max(count - 1, 0), maxPeek) * peek;

/** Geometry, hover and tap expansion, enqueue recoil and drag to reorder;
 * emits the card order while a card drags between slots. */
export const ArrangeQueuedStack = Mount.makeStream(
  'ArrangeQueuedStack',
  { args: {} },
  (root: HTMLElement) =>
    Stream.callback<readonly string[]>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => mountQueuedStack(root, (ids) => Queue.offerUnsafe(queue, ids))),
        (cleanup) => Effect.sync(cleanup),
      ),
    ),
);

export const QueuedStackProps = Schema.Struct({
  queue: Schema.Array(QueuedMessage),
  size: Schema.optional(Schema.Literals(['default', 'compact'])),
  radius: Schema.optional(Schema.Literals(['rounded', 'pill', 'sharp'])),
  icons: Schema.optional(Schema.String),
  /** Distance from the container's bottom edge. Omitted, the stack sits 8px
   * above the sibling InputMessage and follows its height. */
  bottom: Schema.optional(Schema.Number),
});
const QueuedStackMessage = UiSchema.TaggedEnum({
  ClickedEdit: { id: Schema.String },
  ClickedRemove: { id: Schema.String },
  DraggedCard: { ids: Schema.Array(Schema.String) },
});
export const QueuedStackEvents = UiSchema.TaggedEnum({
  RequestedQueue: { queue: Schema.Array(QueuedMessage) },
  /** Pull the card back into the composer (✎ or double-click). */
  RequestedEdit: { item: QueuedMessage },
  RequestedRemove: { item: QueuedMessage },
});

/** Upstream's QueuedStack block: a Sonner-style pile of queued messages over
 * the composer. Collapsed, the front card and two peeks show; hovering (or a
 * tap on touch) fans it out, and while fanned out a card drags to reorder.
 * The queue is the consumer's, changed through events. */
export const QueuedStack = Html.component({
  name: 'QueuedStack',
  props: QueuedStackProps,
  model: Schema.Struct({}),
  message: QueuedStackMessage,
  events: QueuedStackEvents,
}).make({
  init: () => ({}),
  update: ($, message) => {
    const queue = $.props.queue;
    return QueuedStackMessage.match(message, {
      ClickedEdit: ({ id }) => {
        const item = queue.find((entry) => entry.id === id);
        return item ? $.emit(QueuedStackEvents.RequestedEdit({ item })) : $.model;
      },
      ClickedRemove: ({ id }) => {
        const item = queue.find((entry) => entry.id === id);
        return item ? $.emit(QueuedStackEvents.RequestedRemove({ item })) : $.model;
      },
      DraggedCard: ({ ids }) => {
        const byId = new Map(queue.map((entry) => [entry.id, entry]));
        const next = ids.flatMap((id) => byId.get(id) ?? []);
        return next.length === queue.length
          ? $.emit(QueuedStackEvents.RequestedQueue({ queue: next }))
          : $.model;
      },
    });
  },
  view: (h) => {
    const props = h.props;
    type Msg = typeof QueuedStackMessage.Type;
    const M = QueuedStackMessage;
    const size = props.size ?? 'default';
    const compact = size === 'compact';
    const count = props.queue.length;
    // A distinct key: the empty placeholder must not be patched into the
    // stack, or its mount would never run.
    if (count === 0) return h.div.key('empty').attr('data-slot', 'queued-empty');
    const glyph = (name: IconName, px: number, stroke: number) =>
      h.span
        .class(style.glyph(px, stroke))
        .attr('data-slot', 'queued-glyph')

        .children(Icon<Msg>(name, props.icons));
    // Thumbnails inset 8px (7 compact) from the card follow its curve.
    const attachmentRadius = Math.max(0, shapeRadius(props.radius) - (compact ? 7 : 8));
    const hidden = Math.max(0, count - (maxPeek + 1));
    const action = (key: string, label: string, aria: string, name: 'pencil' | 'x', message: Msg) =>
      Tooltip(h, {
        key,
        props: { content: label, side: 'top', radius: props.radius },
        trigger: (element) =>
          element
            .class(style.action(props.radius))
            .attr('data-slot', 'queued-action')
            .attrs({ type: 'button', 'aria-label': aria })
            .on('click', message)
            .children(glyph(name, 14, name === 'x' ? 2.5 : 2)),
      });
    return h.div
      .key('stack')
      .class(style.root)
      .attr('data-slot', 'queued-stack')
      .attrs({
        'data-size': size,
        'data-radius': props.radius ?? 'rounded',
        'data-count': String(count),
        'data-bottom': props.bottom === undefined ? undefined : String(props.bottom),
      })
      .onMount(ArrangeQueuedStack({}).pipe(Mount.map((ids) => M.DraggedCard({ ids }))))
      .children(
        h.div
          .class(style.inner)
          .attr('data-slot', 'queued-inner')
          .children(
            Tooltip(h, {
              key: 'count',
              props: {
                content: `${count} queued message${count === 1 ? '' : 's'}`,
                side: 'left',
                radius: props.radius,
              },
              trigger: (element) =>
                element
                  .class(style.gutter)
                  .attr('data-slot', 'queued-gutter')
                  .style({ height: cardHeight(size) + 'px', width: '40px' })
                  .attrs({ type: 'button', tabindex: '-1' })
                  .children(
                    hidden > 0
                      ? h.span
                          .key('count')
                          .class(style.count)
                          .attr('data-slot', 'queued-count')
                          .style({ fontVariationSettings: "'wght' 550, 'opsz' 18" })
                          .children(String(count))
                      : null,
                    glyph('corner-down-right', 16, 2).key('glyph'),
                  ),
            }),
            Tooltip(h, {
              key: 'collapse',
              props: { content: 'Collapse', side: 'left', radius: props.radius },
              trigger: (element) =>
                element
                  .class(style.collapse(props.radius))
                  .attr('data-slot', 'queued-collapse')
                  .style({ height: cardHeight(size) + 'px', width: '40px' })
                  .attrs({
                    type: 'button',
                    'aria-label': 'Collapse queued messages',
                    'data-qs-collapse': '',
                  })
                  .children(glyph('chevron-down', 18, 2)),
            }),
            props.queue.map((item, index) => {
              const label =
                item.text || `${item.files.length} attachment${item.files.length === 1 ? '' : 's'}`;
              return h.div
                .key(item.id)
                .class(style.card(compact, item.files.length > 0, props.radius))
                .attr('data-slot', 'queued-card')
                .style({ height: cardHeight(size) + 'px' })
                .attrs({
                  'data-qs-card': item.id,
                  'data-index': String(index),
                  'data-files': item.files.length > 0 ? '' : undefined,
                })
                .on('dblclick', M.ClickedEdit({ id: item.id }))
                .children(
                  item.files.length > 0
                    ? h.div
                        .key('files')
                        .class(style.files)
                        .attr('data-slot', 'queued-files')
                        .children(
                          item.files.slice(0, 3).map((file, position) =>
                            FileThumbnail(h, {
                              file,
                              size: compact ? 24 : 28,
                              radius: attachmentRadius,
                            }).key(`${file.name}-${file.size}-${position}`),
                          ),
                          item.files.length > 3
                            ? h.span
                                .key('more')
                                .class(style.more(compact))
                                .attr('data-slot', 'queued-more')
                                .style({ borderRadius: `${attachmentRadius}px` })
                                .children(`+${item.files.length - 3}`)
                            : null,
                        )
                    : null,
                  h.span
                    .key('label')
                    .class(style.label)
                    .attr('data-slot', 'queued-label')
                    .children(label),
                  h.div
                    .key('actions')
                    .class(style.actions)
                    .attr('data-slot', 'queued-actions')
                    .children(
                      action(
                        `edit-${item.id}`,
                        'Edit',
                        `Edit queued message: ${item.text}`,
                        'pencil',
                        M.ClickedEdit({ id: item.id }),
                      ),
                      action(
                        `remove-${item.id}`,
                        'Remove',
                        `Remove queued message: ${item.text}`,
                        'x',
                        M.ClickedRemove({ id: item.id }),
                      ),
                    ),
                );
            }),
          ),
      );
  },
});
