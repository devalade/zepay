import * as popupStyle from '../popup/classes';
import { Command, Mount, UiSchema } from '@effect/ui';
import { Html } from '@effect/ui/html';
import { Positioning } from '@effect/ui-kit';
import { Effect, Option, Queue, Schema, Stream } from 'effect';
import { Icon } from '../icons';
import { ScrollArea } from '../scroll-area';
import { mountTimeInput, mountTimeList } from './behaviour';
import { formatDuration, formatTime, type TimeSlot } from './time';
import * as Edit from './time-field-state';
import * as dateStyle from './classes';

/** The input's focus, leaving and Escape handling. */
export const RunTimeInput = Mount.makeStream(
  'RunTimeInput',
  { args: { listId: Schema.String } },
  (element: HTMLElement, { listId }) =>
    Stream.callback<boolean>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() =>
          mountTimeInput(element, listId, (insideList) => Queue.offerUnsafe(queue, insideList)),
        ),
        (dispose) => Effect.sync(dispose),
      ),
    ),
);
/** The slot list's hover, scroll requests and outside presses. */
export const RunTimeList = Mount.makeStream(
  'RunTimeList',
  { args: { anchorId: Schema.String } },
  (list: HTMLElement, { anchorId }) =>
    Stream.callback<Edit.Message>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() =>
          mountTimeList(list, anchorId, (message) => Queue.offerUnsafe(queue, message)),
        ),
        (dispose) => Effect.sync(dispose),
      ),
    ),
);

const Presence = Schema.Literals(['closed', 'entering', 'open', 'leaving']);
export type Presence = typeof Presence.Type;

const TimeSlotSchema = Schema.Struct({
  minutes: Schema.Number,
  duration: Schema.optional(Schema.Number),
});
export const TimeFieldProps = Schema.Struct({
  id: Schema.String,
  value: Schema.NullOr(Schema.Number),
  slots: Schema.Array(TimeSlotSchema),
  fallback: Schema.Number,
  hourCycle: Schema.Literals([12, 24]),
  locale: Schema.optional(Schema.String),
  disabled: Schema.optional(Schema.Boolean),
  label: Schema.String,
  placeholder: Schema.String,
  /** The element the popup's shield leaves open, the whole picker. */
  liveAnchorId: Schema.optional(Schema.String),
  radius: Schema.optional(Schema.Literals(['rounded', 'pill', 'sharp'])),
  size: Schema.optional(Schema.Literals(['default', 'compact'])),
  icon: Schema.Literals(['clock', 'arrow-right']),
  icons: Schema.optional(Schema.String),
  /** A range's length, shown after the end time. */
  duration: Schema.optional(Schema.String),
});
export type TimeFieldProps = typeof TimeFieldProps.Type;

const TimeFieldMessage = UiSchema.TaggedEnum({
  EditedTime: { message: Edit.Message },
  ChangedTimePlacement: { placement: Positioning.Placement },
  CompletedWaitForTimeFrame: { generation: Schema.Number },
  CompletedWaitForTimeExit: { generation: Schema.Number },
});
type TimeFieldMessage = typeof TimeFieldMessage.Type;
export const TimeFieldEvents = UiSchema.TaggedEnum({ Committed: { minutes: Schema.Number } });

/** The popup's first frame passes before its entrance transition starts. */
export const WaitForFrame = Command.make(
  'WaitForFrame',
  { args: { generation: Schema.Number } },
  ({ generation }) =>
    Effect.callback<number>((resume) => {
      if (typeof requestAnimationFrame === 'undefined') return resume(Effect.succeed(generation));
      const frame = requestAnimationFrame(() =>
        requestAnimationFrame(() => resume(Effect.succeed(generation))),
      );
      return Effect.sync(() => cancelAnimationFrame(frame));
    }),
);
/** A closing popup stays through its 60ms exit. */
export const WaitForExit = Command.make(
  'WaitForExit',
  { args: { generation: Schema.Number } },
  ({ generation }) => Effect.sleep('90 millis').pipe(Effect.as(generation)),
);

const cache = new WeakMap<
  readonly TimeSlot[],
  Map<string, { labels: readonly string[]; widest: readonly string[] }>
>();
function formatted(props: TimeFieldProps) {
  let entries = cache.get(props.slots);
  if (!entries) {
    entries = new Map();
    cache.set(props.slots, entries);
  }
  const key = `${props.hourCycle}:${props.locale ?? ''}`,
    cached = entries.get(key);
  if (cached) return cached;
  const labels = props.slots.map((slot) => formatTime(slot.minutes, props.hourCycle, props.locale)),
    longest = labels.reduce((a, b) => (b.length > a.length ? b : a), ''),
    twin = longest.replace(/AM|PM/, (value) => (value === 'AM' ? 'PM' : 'AM')),
    result = { labels, widest: twin === longest ? [longest] : [longest, twin] };
  entries.set(key, result);
  return result;
}

const anchorIdOf = (id: string) => `${id}-slots-button`;
const optionsOf = (props: TimeFieldProps): Edit.Options => props;

/** One of the picker's time inputs: typed, or picked from a list of slots
 * that opens under it while focus stays in the input. */
export const TimeField = Html.component({
  name: 'FluidTimeField',
  props: TimeFieldProps,
  model: Schema.Struct({
    edit: Edit.Model,
    openTarget: Schema.Option(Schema.Number),
    presence: Presence,
    presenceGeneration: Schema.Number,
    side: Schema.String,
  }),
  message: TimeFieldMessage,
  events: TimeFieldEvents,
  restore: false,
}).make({
  init: () => ({
    edit: Edit.init(),
    openTarget: Option.none(),
    presence: 'closed' as const,
    presenceGeneration: 0,
    side: 'bottom',
  }),
  update: ($, message) =>
    TimeFieldMessage.match(message, {
      EditedTime: ({ message: edit }) => {
        const result = Edit.update($.model.edit, edit, optionsOf($.props));
        const opening = !$.model.edit.isOpen && result.model.isOpen,
          closing = $.model.edit.isOpen && !result.model.isOpen,
          generation = $.model.presenceGeneration + 1;
        const step = $.evolve({
          edit: result.model,
          openTarget:
            opening && edit._tag !== 'Changed' ? result.model.activeIndex : $.model.openTarget,
          ...(opening
            ? {
                presence: $.model.presence === 'open' ? 'open' : 'entering',
                presenceGeneration: generation,
              }
            : closing
              ? { presence: 'leaving', presenceGeneration: generation }
              : {}),
        });
        const timed = opening
          ? $.model.presence === 'open'
            ? step
            : step.run(
                WaitForFrame.make({ generation }).pipe(
                  Command.map((value) =>
                    TimeFieldMessage.CompletedWaitForTimeFrame({ generation: value }),
                  ),
                ),
              )
          : closing
            ? step.run(
                WaitForExit.make({ generation }).pipe(
                  Command.map((value) =>
                    TimeFieldMessage.CompletedWaitForTimeExit({ generation: value }),
                  ),
                ),
              )
            : step;
        return result.outMessage
          ? timed.emit(TimeFieldEvents.Committed({ minutes: result.outMessage.minutes }))
          : timed;
      },
      ChangedTimePlacement: ({ placement }) =>
        $.model.side === placement.side ? $.model : $.evolve({ side: placement.side }),
      CompletedWaitForTimeFrame: ({ generation }) =>
        generation === $.model.presenceGeneration && $.model.presence === 'entering'
          ? $.evolve({ presence: 'open' })
          : $.model,
      CompletedWaitForTimeExit: ({ generation }) =>
        generation === $.model.presenceGeneration && $.model.presence === 'leaving'
          ? $.evolve({ presence: 'closed' })
          : $.model,
    }),
  view: (h, model) => {
    const props = h.props;
    type Msg = TimeFieldMessage;
    const M = TimeFieldMessage;
    const edited = (message: Edit.Message) => M.EditedTime({ message });
    const { labels, widest } = formatted(props);
    const text = Edit.display(model.edit, optionsOf(props)),
      selected = Edit.selectedIndex(optionsOf(props)),
      listId = `${props.id}-list`,
      anchorId = anchorIdOf(props.id),
      panelId = `${props.id}-slots-panel`,
      active = Option.getOrUndefined(model.edit.activeIndex),
      editing = String(model.edit.isOpen || Option.isSome(model.edit.draft));
    const args = Positioning.trackArgs(
      { side: 'bottom', align: 'start', sideOffset: 6, collisionPadding: 8 },
      {
        side: 'bottom',
        // Flip above when it doesn't fit below, never to the side, as
        // Foldkit's anchor does; the panel's max-height takes the rest.
        collisionAvoidance: Positioning.dropdownCollisionAvoidance,
        anchorSelector: `[id="${anchorId}"]`,
      },
    );
    const shown = model.presence !== 'closed';
    return h.span
      .attr('data-slot', 'time-field-host')
      .class(dateStyle.timeFieldHost)
      .children(
        h.span
          .key('field')
          .id(anchorId)
          .class(dateStyle.time)
          .attrs({
            'data-slot': 'date-picker-time',
            'data-datepicker-segment': '',
            'data-editing': editing,
          })
          .onMount(
            RunTimeInput({ listId }).pipe(
              Mount.map((insideList) => edited(Edit.make.Blurred(insideList))),
            ),
          )
          .children(
            h.span
              .attr('data-slot', 'date-picker-icon')
              .class(dateStyle.icon)
              .attr('aria-hidden', 'true')
              .children(Icon<Msg>(props.icon, props.icons)),
            h.span
              .attr('data-slot', 'time-input-grid')
              .class(dateStyle.timeInputGrid)
              .children(
                [text || props.placeholder, ...widest].map((value) =>
                  h.span
                    .attr('data-slot', 'time-input-sizer')
                    .class(dateStyle.timeInputSizer)
                    .attr('aria-hidden', 'true')
                    .children(value),
                ),
                h.input
                  .id(`${props.id}-input`)
                  .attrs({
                    type: 'text',
                    inputmode: 'text',
                    size: '1',
                    role: 'combobox',
                    'aria-label': props.label,
                    'aria-expanded': `${model.edit.isOpen}`,
                    'aria-autocomplete': 'list',
                    'aria-controls': model.edit.isOpen ? listId : undefined,
                    'aria-activedescendant':
                      model.edit.isOpen && active !== undefined ? `${listId}-${active}` : undefined,
                    autocomplete: 'off',
                    spellcheck: 'false',
                    placeholder: props.placeholder,
                  })
                  .disabled(!!props.disabled)
                  .value(text)
                  .on('focus', edited(Edit.make.Opened()))
                  .on('click', edited(Edit.make.Opened()))
                  .on('input', ({ value }) => edited(Edit.make.Changed(value)))
                  .on(
                    'keydown',
                    ({ key }) =>
                      Edit.handlesKey(model.edit, key)
                        ? edited(Edit.make.PressedKey(key))
                        : undefined,
                    { preventDefault: true },
                  ),
              ),
            props.duration
              ? h.span
                  .key('suffix')
                  .attr('data-slot', 'time-suffix')
                  .class(dateStyle.timeSuffix)
                  .attr('data-editing', editing)
                  .children(
                    h.span
                      .class(dateStyle.duration)
                      .attr('data-slot', 'date-picker-duration')
                      .children(props.duration),
                  )
              : null,
          ),
        shown
          ? h.div
              .key('shield')
              .attr('data-popup-backdrop', '')
              .class(popupStyle.shield)
              .attrs({
                'aria-hidden': 'true',
                'data-slot': 'popup-shield',
                'data-shield-for': panelId,
                'data-shield-anchor': props.liveAnchorId ?? anchorId,
              })
          : null,
        shown
          ? h.div
              .key('positioner')
              .attr('data-popup-positioner', '')
              .class(popupStyle.positioner)
              .popover('manual', true)
              .attr('style', Positioning.positionerStyle(args.positionMethod))
              .onMount(
                Positioning.TrackPosition(args).pipe(
                  Mount.map((placement) => M.ChangedTimePlacement({ placement })),
                ),
              )
              .children(
                h.div
                  .id(panelId)
                  .attr('data-popup', '')
                  .attr('data-slot', 'time-popup')
                  .class(`${popupStyle.panel} ${dateStyle.timePopup}`)
                  .attrs({
                    'data-radius': props.radius === 'sharp' ? 'sharp' : 'rounded',
                    'data-open': String(model.edit.isOpen),
                    'data-size': props.size ?? 'default',
                    'data-placement': model.side,
                    'data-transition': model.presence === 'open' ? undefined : '',
                    'data-closed':
                      model.presence === 'entering' || model.presence === 'leaving'
                        ? ''
                        : undefined,
                    'data-leave': model.presence === 'leaving' ? '' : undefined,
                  })
                  .children(
                    ScrollArea(h, {
                      className: dateStyle.timeScroll,
                      viewportClassName: dateStyle.timeViewport,
                      // Focus stays in the input; the list sits beside it in
                      // the Tab order, so its viewport takes none.
                      viewportFocusable: false,
                      children: [
                        h.div
                          .id(listId)
                          .attr('data-slot', 'time-list')
                          .class(dateStyle.timeList)
                          .attrs({
                            role: 'listbox',
                            'aria-label': props.label,
                            'data-duration': String(
                              props.slots.some((slot) => slot.duration !== undefined),
                            ),
                            'data-active-index': active === undefined ? '' : String(active),
                            'data-open-target': Option.isSome(model.openTarget)
                              ? String(model.openTarget.value)
                              : '',
                            'data-scroll-generation': String(model.edit.scrollGeneration),
                            'data-scroll-center': String(model.edit.scrollCenter),
                          })
                          .onMount(RunTimeList({ anchorId }).pipe(Mount.map(edited)))
                          .children(
                            props.slots.map((slot, index) =>
                              h.div
                                .key(String(slot.minutes))
                                .id(`${listId}-${index}`)
                                .attr('data-slot', 'time-option')
                                .class(dateStyle.timeOption)
                                .attrs({
                                  role: 'option',
                                  'aria-selected': `${index === selected}`,
                                  'data-active': String(index === active),
                                })
                                .on('click', edited(Edit.make.Picked(index)))
                                .children(
                                  h.span
                                    .attr('data-slot', 'time-option-label')
                                    .class(dateStyle.timeOptionLabel)
                                    .children(
                                      [labels[index]!, ...widest].map((value) =>
                                        h.span
                                          .attr('data-slot', 'time-option-sizer')
                                          .class(dateStyle.timeOptionSizer)
                                          .attr('aria-hidden', 'true')
                                          .children(value),
                                      ),
                                      h.span.children(labels[index]!),
                                    ),
                                  slot.duration === undefined
                                    ? null
                                    : h.span
                                        .attr('data-slot', 'time-option-duration')
                                        .class(dateStyle.timeOptionDuration)
                                        .children(formatDuration(slot.duration)),
                                ),
                            ),
                          ),
                      ],
                    }),
                  ),
              )
          : null,
      );
  },
});
