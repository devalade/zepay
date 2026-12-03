import * as popupStyle from '../popup/classes';
import { Command, Component, Mount, UiSchema } from '@effect/ui';
import { Html } from '@effect/ui/html';
import { Positioning } from '@effect/ui-kit';
import { Effect, Option, Queue, Schema, Stream } from 'effect';
import { Calendar, type CalendarProps } from '../calendar';
import { Day, firstOfMonth, fromNative, isEqual, key, toNative } from '../calendar/dates';
import type { DateRange } from '../calendar/matchers';
import { initialMonth } from '../calendar/navigation';
import { Selection, fromSelected, none, toSelected } from '../calendar/selection';
import { Icon } from '../icons';
import {
  mountClearButton,
  mountDatePanel,
  mountField,
  type FieldEvent,
} from './behaviour';
import {
  formatDateLabel,
  formatRangeLabel,
  formValue,
  labelParts,
  rangeLabelOptions,
  rangeWithYear,
  singleLabelOptions,
  widestLabelParts,
} from './labels';
import {
  buildSlots,
  changeTimeRange,
  formatDuration,
  minutesToTime,
  resolveHourCycle,
  timeToMinutes,
  type TimeSlot,
} from './time';
import { TimeField, WaitForExit, WaitForFrame, type TimeFieldProps } from './time-field';
import { TimeRange, type Preset } from './types';
import { parseDateInput } from './parse-date';
import * as dateStyle from './classes';

export { TimeRange };
export type { Preset };

const opaque = <T>() => Schema.declare((_: unknown): _ is T => true);
type CalendarOptions = Omit<
  CalendarProps,
  'id' | 'today' | 'mode' | 'selected' | 'defaultSelected' | 'month' | 'numberOfMonths'
>;

export const DatePickerProps = Schema.Struct({
  id: Schema.String,
  /** The day the calendar marks as today and opens on when nothing is picked. */
  today: Day,
  mode: Schema.optional(Schema.Literals(['single', 'range'])),
  /** Controlled: the picked day or range. Leave it out and the picker keeps
   * its own, starting from `defaultValue`. */
  value: Schema.optional(Selection),
  defaultValue: Schema.optional(Selection),
  timeMode: Schema.optional(Schema.Literals(['none', 'time', 'range'])),
  /** Controlled: the time as HH:mm, or null for none. */
  time: Schema.optional(Schema.NullOr(Schema.String)),
  defaultTime: Schema.optional(Schema.NullOr(Schema.String)),
  /** Controlled: the time range, or null for none. */
  timeRange: Schema.optional(Schema.NullOr(TimeRange)),
  defaultTimeRange: Schema.optional(Schema.NullOr(TimeRange)),
  step: Schema.optional(Schema.Number),
  hourCycle: Schema.optional(Schema.Literals([12, 24])),
  locale: Schema.optional(Schema.String),
  disabled: Schema.optional(Schema.Boolean),
  size: Schema.optional(Schema.Literals(['default', 'compact'])),
  numberOfMonths: Schema.optional(Schema.Literals([1, 2])),
  orientation: Schema.optional(Schema.Literals(['auto', 'horizontal', 'vertical'])),
  presets: Schema.optional(opaque<readonly Preset[]>()),
  calendarProps: Schema.optional(opaque<CalendarOptions>()),
  variant: Schema.optional(Schema.Literals(['outline', 'ghost'])),
  radius: Schema.optional(Schema.Literals(['rounded', 'pill', 'sharp'])),
  placeholder: Schema.optional(Schema.String),
  clearable: Schema.optional(Schema.Boolean),
  icons: Schema.optional(Schema.String),
  label: Schema.optional(Schema.String),
  /** Size the trigger to its current label instead of the widest date. */
  fitLabel: Schema.optional(Schema.Boolean),
  /** Submits the picked value, with its time, under this name. */
  name: Schema.optional(Schema.String),
  /** Lets the user type a date into the trigger. */
  typeable: Schema.optional(Schema.Boolean),
  /** Controlled: whether the panel is open. The picker reports what the user
   * asks for in `OpenChanged`. */
  open: Schema.optional(Schema.Boolean),
  defaultOpen: Schema.optional(Schema.Boolean),
});
export type DatePickerProps = typeof DatePickerProps.Type;

const Presence = Schema.Literals(['closed', 'entering', 'open', 'leaving']);
export const DatePickerModel = Schema.Struct({
  open: Schema.Boolean,
  presence: Presence,
  presenceGeneration: Schema.Number,
  side: Schema.String,
  /** Each open starts a fresh calendar. */
  openGeneration: Schema.Number,
  month: Day,
  value: Selection,
  draft: Schema.Option(Selection),
  /** The text typed into a typeable trigger, until it commits or reverts. */
  typedDate: Schema.NullOr(Schema.String),
  time: Schema.NullOr(Schema.String),
  timeRange: Schema.NullOr(TimeRange),
  nowMinutes: Schema.Number,
  twoRows: Schema.Boolean,
  viewportWidth: Schema.Number,
  ackGeneration: Schema.Number,
  ackPending: Schema.Boolean,
  clearState: Schema.Literals(['initial', 'hidden', 'visible', 'leaving']),
  clearGeneration: Schema.Number,
});
export type DatePickerModel = typeof DatePickerModel.Type;

const DatePickerMessage = UiSchema.TaggedEnum({
  ClickedTrigger: {},
  ClickedDateText: {},
  UpdatedDateText: { text: Schema.String },
  PressedDateTextKey: { key: Schema.String },
  ClickedBackdrop: {},
  DismissedPanel: { reason: Schema.Literals(['escape', 'focus-out']) },
  ChangedPlacement: { placement: Positioning.Placement },
  CompletedWaitForFrame: { generation: Schema.Number },
  CompletedWaitForExit: { generation: Schema.Number },
  ReportedField: { event: opaque<FieldEvent>() },
  ExitedClear: { generation: Schema.Number },
  SelectedCalendarDay: { selection: Selection },
  ChangedCalendarMonth: { month: Day },
  ClickedPreset: { index: Schema.Number },
  ClickedClear: {},
  CommittedTime: { field: Schema.Literals(['time', 'start', 'end']), minutes: Schema.Number },
});
type DatePickerMessage = typeof DatePickerMessage.Type;
export const DatePickerEvents = UiSchema.TaggedEnum({
  ValueChanged: { value: Selection },
  TimeChanged: { time: Schema.NullOr(Schema.String) },
  TimeRangeChanged: { range: Schema.NullOr(TimeRange) },
  Cleared: {
    value: Selection,
    time: Schema.NullOr(Schema.String),
    timeRange: Schema.NullOr(TimeRange),
    timeMode: Schema.Literals(['time', 'range']),
  },
  OpenChanged: { open: Schema.Boolean },
});

/** The field's hover, row layout, clock, viewport and the auto-close beat. */
export const RunDatePicker = Mount.makeStream('RunDatePicker', { args: {} }, (root: HTMLElement) =>
  Stream.callback<FieldEvent>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => mountField(root, (event) => Queue.offerUnsafe(queue, event))),
      (dispose) => Effect.sync(dispose),
    ),
  ),
);
/** The open panel's shield, height and presets hover; it asks to close on
 * Escape and when focus leaves it, as upstream's Radix popover does. */
export const RunDatePanel = Mount.makeStream(
  'RunDatePanel',
  { args: { pickerId: Schema.String } },
  (content: HTMLElement, { pickerId }) =>
    Stream.callback<'escape' | 'focus-out'>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const dispose = mountDatePanel(content);
          const panel = content.closest<HTMLElement>('[data-slot="date-picker-popup"]') ?? content;
          const document = content.ownerDocument;
          const key = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !event.defaultPrevented)
              Queue.offerUnsafe(queue, 'escape');
          };
          const out = (event: FocusEvent) => {
            const next = event.relatedTarget;
            if (!(next instanceof Node)) return;
            // Focus moving to the trigger is a click on it, which toggles.
            if (panel.contains(next) || document.getElementById(`${pickerId}-date-button`) === next)
              return;
            Queue.offerUnsafe(queue, 'focus-out');
          };
          document.addEventListener('keydown', key);
          panel.addEventListener('focusout', out);
          return () => {
            dispose();
            document.removeEventListener('keydown', key);
            panel.removeEventListener('focusout', out);
          };
        }),
        (dispose) => Effect.sync(dispose),
      ),
    ),
);
/** The clear button fades in and out, kept in the tree through its exit. */
export const RunClearButton = Mount.makeStream(
  'RunClearButton',
  { args: {} },
  (button: HTMLElement) =>
    Stream.callback<number>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() =>
          mountClearButton(button, (generation) => Queue.offerUnsafe(queue, generation)),
        ),
        (dispose) => Effect.sync(dispose),
      ),
    ),
);
/** Returns focus to the trigger as the panel closes from inside. */
export const FocusTrigger = Command.make(
  'FocusTrigger',
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.sync(() => {
      if (typeof document !== 'undefined') {
        const trigger = document.getElementById(id);
        const panel = document.getElementById(id.replace(/-button$/, '-panel'));
        if (
          !document.activeElement ||
          document.activeElement === document.body ||
          panel?.contains(document.activeElement)
        )
          trigger?.focus({ preventScroll: true });
      }
      return Component.noop;
    }),
);

/** Tab from a typed trigger leaves the open panel, which follows it in the
 * document, for the next field after the trigger, as Foldkit's portalled
 * panel lets it. */
export const FocusAfterTrigger = Command.make(
  'FocusAfterTrigger',
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.sync(() => {
      if (typeof document === 'undefined') return Component.noop;
      const trigger = document.getElementById(id);
      const panel = document.getElementById(id.replace(/-button$/, '-panel'));
      if (!trigger) return Component.noop;
      const tabbable = [
        ...document.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
        ),
      ].filter(
        (element) =>
          !panel?.contains(element) &&
          !element.closest('[inert],[hidden]') &&
          element.tabIndex >= 0 &&
          trigger.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
      tabbable[0]?.focus();
      return Component.noop;
    }),
);

export const triggerId = (id: string): string => `${id}-date-button`;
const panelId = (id: string): string => `${id}-date-panel`;

type TimeMode = 'none' | 'time' | 'range';
const timeModeOf = (props: DatePickerProps): TimeMode =>
  props.timeMode ??
  (props.time !== undefined || props.defaultTime !== undefined
    ? 'time'
    : props.timeRange !== undefined || props.defaultTimeRange !== undefined
      ? 'range'
      : 'none');
const timeOf = (model: DatePickerModel, props: DatePickerProps) =>
  props.time !== undefined ? props.time : model.time;
const timeRangeOf = (model: DatePickerModel, props: DatePickerProps) =>
  props.timeRange !== undefined ? props.timeRange : model.timeRange;
const valueOf = (model: DatePickerModel, props: DatePickerProps) => props.value ?? model.value;
const monthsOf = (props: DatePickerProps): 1 | 2 =>
  props.numberOfMonths ?? (props.mode === 'range' ? 2 : 1);
const orientationOf = (model: DatePickerModel, props: DatePickerProps) => {
  if (props.orientation && props.orientation !== 'auto') return props.orientation;
  const cell = props.calendarProps?.cellSize ?? (props.size === 'compact' ? 32 : 36);
  const needed =
    (7 + (props.calendarProps?.showWeekNumber ? 0.75 : 0)) * cell * 2 +
    24 +
    24 +
    (props.mode === 'range' && props.presets?.length ? 152 : 0);
  return model.viewportWidth - 16 >= needed ? 'horizontal' : 'vertical';
};
const anchorOf = (value: Selection): Day | undefined =>
  value._tag === 'Single'
    ? value.date
    : value._tag === 'Range'
      ? Option.getOrUndefined(value.from)
      : undefined;

// Keep the slot arrays stable, as the reference's useMemo does, so their
// formatting and width candidates are reused.
const slotCache = new Map<string, readonly TimeSlot[]>();
function slots(step: number, after?: number): readonly TimeSlot[] {
  const cacheKey = `${step}:${after ?? 'day'}`;
  const cached = slotCache.get(cacheKey);
  if (cached) return cached;
  const result = buildSlots(step, after);
  if (slotCache.size >= 64) slotCache.delete(slotCache.keys().next().value!);
  slotCache.set(cacheKey, result);
  return result;
}
type TimeFieldName = 'time' | 'start' | 'end';
function timeOptions(model: DatePickerModel, props: DatePickerProps, field: TimeFieldName) {
  const range = timeRangeOf(model, props),
    start = timeToMinutes(range?.start),
    step = props.step ?? 15;
  return {
    value: timeToMinutes(
      field === 'time' ? timeOf(model, props) : field === 'start' ? range?.start : range?.end,
    ),
    slots:
      field === 'end'
        ? slots(step, start ?? model.nowMinutes - (model.nowMinutes % step))
        : slots(step),
    fallback: field === 'end' ? (start ?? model.nowMinutes) + 60 : model.nowMinutes,
    hourCycle: resolveHourCycle(props.locale, props.hourCycle),
    locale: props.locale,
    disabled: props.disabled,
  };
}

/** Fluid's date picker: a trigger showing the picked day or range, a panel
 * with the calendar and range presets, optional time or time-range inputs,
 * and a clear button. */
export const DatePicker = Html.component({
  name: 'FluidDatePicker',
  props: DatePickerProps,
  model: DatePickerModel,
  message: DatePickerMessage,
  events: DatePickerEvents,
  restore: false,
}).make({
  init: ({ props }) => {
    const now = new Date();
    const value = props.defaultValue ?? none();
    const open = props.open ?? props.defaultOpen ?? false;
    return {
      open,
      // An initially open panel enters once the field has mounted.
      presence: open ? ('entering' as const) : ('closed' as const),
      presenceGeneration: 0,
      side: 'bottom',
      openGeneration: open ? 1 : 0,
      month: initialMonth(anchorOf(props.value ?? value) ?? props.today, {
        startMonth: props.calendarProps?.startMonth,
        endMonth: props.calendarProps?.endMonth,
        numberOfMonths: monthsOf(props),
      }),
      value,
      draft: Option.none(),
      typedDate: null,
      time: props.defaultTime ?? null,
      timeRange: props.defaultTimeRange ?? null,
      nowMinutes: now.getHours() * 60 + now.getMinutes(),
      twoRows: false,
      viewportWidth: typeof window === 'undefined' ? 1024 : window.innerWidth,
      ackGeneration: 0,
      ackPending: false,
      clearState: 'initial' as const,
      clearGeneration: 0,
    };
  },
  update: ($, message) => {
    const props = $.props;
    type Step = ReturnType<typeof $.set>;
    const setValue = (model: DatePickerModel, next: Selection): DatePickerModel =>
      props.value !== undefined ? model : { ...model, value: next };
    // Opening resets the draft and starts a fresh calendar at the picked
    // day; closing returns focus to the trigger when it was inside. With a
    // controlled `open`, the user's request is only reported, and the prop's
    // change arrives as `external`.
    const toggle = (
      model: DatePickerModel,
      open: boolean,
      { focus = true, external = false }: { focus?: boolean; external?: boolean } = {},
    ): Step => {
      if (model.open === open) return $.set(model);
      if (!external && props.open !== undefined)
        return $.set(model).emit(DatePickerEvents.OpenChanged({ open }));
      const generation = model.presenceGeneration + 1;
      const base: DatePickerModel = {
        ...model,
        open,
        presenceGeneration: generation,
        ackGeneration: model.ackGeneration + 1,
        ackPending: false,
        draft: Option.none(),
      };
      if (open) {
        const anchor = anchorOf(valueOf(model, props));
        const step = $.set({
          ...base,
          presence: model.presence === 'open' ? 'open' : 'entering',
          openGeneration: model.openGeneration + 1,
          month: initialMonth(anchor ?? props.today, {
            startMonth: props.calendarProps?.startMonth,
            endMonth: props.calendarProps?.endMonth,
            numberOfMonths: monthsOf(props),
          }),
        });
        const reported = external ? step : step.emit(DatePickerEvents.OpenChanged({ open: true }));
        return model.presence === 'open'
          ? reported
          : reported.run(
              WaitForFrame.make({ generation }).pipe(
                Command.map((value) =>
                  DatePickerMessage.CompletedWaitForFrame({ generation: value }),
                ),
              ),
            );
      }
      const closed = $.set({ ...base, presence: 'leaving' });
      const step = (
        external ? closed : closed.emit(DatePickerEvents.OpenChanged({ open: false }))
      ).run(
        WaitForExit.make({ generation }).pipe(
          Command.map((value) => DatePickerMessage.CompletedWaitForExit({ generation: value })),
        ),
      );
      return focus ? step.run(FocusTrigger.make({ id: triggerId(props.id) })) : step;
    };
    // A close from a typeable trigger commits what was typed: a date that
    // parses, or nothing when the text was cleared; other text reverts.
    const closeTyped = (model: DatePickerModel, options: { focus?: boolean } = {}): Step => {
      if (!props.typeable || props.disabled || model.typedDate === null)
        return toggle(model, false, options);
      const text = model.typedDate.trim();
      const parsed = parseDateInput(
        text,
        props.mode ?? 'single',
        props.locale,
        toNative(props.today),
      );
      const reset = { ...model, typedDate: null };
      if (text && !parsed) return toggle(reset, false, options);
      const value = parsed ? fromSelected(parsed) : none();
      return toggle(setValue({ ...reset, draft: Option.none() }, value), false, options).emit(
        DatePickerEvents.ValueChanged({ value }),
      );
    };
    const selected = (model: DatePickerModel, next: Selection): Step => {
      if (props.mode !== 'range')
        return $.set({
          ...setValue(model, next),
          ackPending: next._tag === 'Single',
          ackGeneration: model.ackGeneration + 1,
        }).emit(DatePickerEvents.ValueChanged({ value: next }));
      if (next._tag === 'Range' && Option.isSome(next.from) && Option.isNone(next.to))
        return $.set({ ...model, draft: Option.some(next) });
      const draft = Option.getOrUndefined(model.draft),
        updated = { ...model, draft: Option.none<Selection>() };
      if (!draft)
        return $.set(setValue(updated, next)).emit(DatePickerEvents.ValueChanged({ value: next }));
      const start = draft._tag === 'Range' ? Option.getOrUndefined(draft.from) : undefined;
      const completes =
        next._tag === 'Range' &&
        Option.isSome(next.from) &&
        Option.isSome(next.to) &&
        !!start &&
        (isEqual(next.from.value, start) || isEqual(next.to.value, start));
      return completes
        ? $.set({
            ...setValue(updated, next),
            ackPending: true,
            ackGeneration: model.ackGeneration + 1,
          }).emit(DatePickerEvents.ValueChanged({ value: next }))
        : $.set(updated);
    };
    const field = (event: FieldEvent): Step | DatePickerModel => {
      switch (event._tag) {
        case 'ClearObserved': {
          const state = $.model.clearState;
          if (state === 'initial')
            return $.evolve({ clearState: event.show ? 'visible' : 'hidden' });
          if (event.show)
            return state === 'visible'
              ? $.model
              : $.evolve({ clearState: 'visible', clearGeneration: (n) => n + 1 });
          return state === 'visible'
            ? $.evolve({ clearState: 'leaving', clearGeneration: (n) => n + 1 })
            : $.model;
        }
        case 'Acknowledged':
          return event.generation !== $.model.ackGeneration || !$.model.ackPending
            ? $.model
            : toggle({ ...$.model, ackPending: false }, false);
        case 'Ready':
          return $.model.presence === 'entering'
            ? $.set($.model).run(
                WaitForFrame.make({ generation: $.model.presenceGeneration }).pipe(
                  Command.map((value) =>
                    DatePickerMessage.CompletedWaitForFrame({ generation: value }),
                  ),
                ),
              )
            : $.model;
        case 'SyncOpen':
          return event.open === $.model.open
            ? $.model
            : toggle($.model, event.open, { external: true, focus: false });
        case 'DateTextFocused':
          return props.typeable && !props.disabled && !$.model.open
            ? toggle($.model, true)
            : $.model;
        case 'DateTextBlurred':
          return props.typeable && !props.disabled
            ? closeTyped($.model, { focus: false })
            : $.model;
        case 'Viewport':
          return $.model.viewportWidth === event.width
            ? $.model
            : $.evolve({ viewportWidth: event.width });
        case 'Clock':
          return $.model.nowMinutes === event.minutes
            ? $.model
            : $.evolve({ nowMinutes: event.minutes });
        case 'RowsChanged':
          return $.model.twoRows === event.twoRows ? $.model : $.evolve({ twoRows: event.twoRows });
        // The time fields are keyed by mode, so a mode change starts them
        // afresh.
        case 'TimeModeChanged':
          return $.model;
      }
    };
    return DatePickerMessage.match(message, {
      ClickedTrigger: () => (props.disabled ? $.model : toggle($.model, !$.model.open)),
      ClickedDateText: () => (props.disabled ? $.model : toggle($.model, true)),
      UpdatedDateText: ({ text }) => {
        if (!props.typeable || props.disabled) return $.model;
        const parsed = parseDateInput(
          text,
          props.mode ?? 'single',
          props.locale,
          toNative(props.today),
        );
        const at = parsed instanceof Date ? parsed : parsed?.from;
        const typed = (model: DatePickerModel): DatePickerModel => ({
          ...model,
          typedDate: text,
          month: at ? firstOfMonth(fromNative(at)) : model.month,
        });
        if ($.model.open) return $.set(typed($.model));
        const opened = toggle($.model, true);
        return opened.evolve({
          typedDate: text,
          ...(at ? { month: firstOfMonth(fromNative(at)) } : {}),
        });
      },
      PressedDateTextKey: ({ key: pressed }) =>
        pressed === 'Tab'
          ? closeTyped($.model, { focus: false }).run(
              FocusAfterTrigger.make({ id: triggerId(props.id) }),
            )
          : pressed === 'Enter'
            ? closeTyped($.model)
            : pressed === 'Escape'
              ? toggle({ ...$.model, typedDate: null }, false)
              : pressed === 'ArrowDown'
                ? toggle($.model, true)
                : $.model,
      ClickedBackdrop: () => closeTyped($.model),
      DismissedPanel: ({ reason }) => closeTyped($.model, { focus: reason === 'escape' }),
      ChangedPlacement: ({ placement }) =>
        $.model.side === placement.side ? $.model : $.evolve({ side: placement.side }),
      CompletedWaitForFrame: ({ generation }) =>
        generation === $.model.presenceGeneration && $.model.presence === 'entering'
          ? $.evolve({ presence: 'open' })
          : $.model,
      CompletedWaitForExit: ({ generation }) =>
        generation === $.model.presenceGeneration && $.model.presence === 'leaving'
          ? $.evolve({ presence: 'closed' })
          : $.model,
      ReportedField: ({ event }) => field(event),
      ExitedClear: ({ generation }) =>
        $.model.clearState === 'leaving' && $.model.clearGeneration === generation
          ? $.evolve({ clearState: 'hidden' })
          : $.model,
      SelectedCalendarDay: ({ selection }) =>
        props.disabled ? $.model : selected({ ...$.model, typedDate: null }, selection),
      ChangedCalendarMonth: ({ month }) => $.evolve({ month }),
      ClickedPreset: ({ index }) => {
        if (props.disabled || props.mode !== 'range') return $.model;
        const preset = props.presets?.[index];
        if (!preset) return $.model;
        const selection = fromSelected(preset.range);
        const next = setValue({ ...$.model, draft: Option.none(), typedDate: null }, selection);
        return $.set({
          ...next,
          month: preset.range.from ? firstOfMonth(fromNative(preset.range.from)) : next.month,
        }).emit(DatePickerEvents.ValueChanged({ value: selection }));
      },
      ClickedClear: () => {
        if (props.disabled) return $.model;
        const mode = timeModeOf(props);
        const next = setValue(
          {
            ...$.model,
            draft: Option.none(),
            typedDate: null,
            ...(mode === 'time' && props.time === undefined ? { time: null } : {}),
            ...(mode === 'range' && props.timeRange === undefined ? { timeRange: null } : {}),
          },
          none(),
        );
        return $.set(next).emit(
          mode === 'none'
            ? DatePickerEvents.ValueChanged({ value: none() })
            : DatePickerEvents.Cleared({
                value: none(),
                time: null,
                timeRange: null,
                timeMode: mode,
              }),
        );
      },
      CommittedTime: ({ field: name, minutes }) => {
        const mode = timeModeOf(props);
        if (mode === 'none' || (mode === 'time') !== (name === 'time')) return $.model;
        if (name === 'time') {
          const time = minutesToTime(minutes);
          return (props.time === undefined ? $.evolve({ time }) : $.set($.model)).emit(
            DatePickerEvents.TimeChanged({ time }),
          );
        }
        const range = changeTimeRange(timeRangeOf($.model, props), name, minutes);
        if (!range) return $.model;
        return (
          props.timeRange === undefined ? $.evolve({ timeRange: range }) : $.set($.model)
        ).emit(DatePickerEvents.TimeRangeChanged({ range }));
      },
    });
  },
  view: (h, model) => {
    const props = h.props;
    type Msg = DatePickerMessage;
    const M = DatePickerMessage;
    const selectedValue = valueOf(model, props),
      native = toSelected(selectedValue),
      rangeMode = props.mode === 'range',
      hasValue = rangeMode
        ? selectedValue._tag === 'Range' && Option.isSome(selectedValue.from)
        : selectedValue._tag === 'Single',
      placeholder = props.placeholder ?? (rangeMode ? 'Pick dates' : 'Pick a date'),
      now = toNative(props.today),
      label = hasValue
        ? selectedValue._tag === 'Single'
          ? formatDateLabel(toNative(selectedValue.date), props.locale, now)
          : formatRangeLabel(native as DateRange, props.locale, now)
        : placeholder;
    const sampleDate =
      selectedValue._tag === 'Single'
        ? toNative(selectedValue.date)
        : new Date(props.today.year, 0, 1);
    const nativeRange = selectedValue._tag === 'Range' ? (native as DateRange) : undefined;
    const formatOptions = rangeMode
      ? rangeLabelOptions(rangeWithYear(nativeRange ?? { from: undefined }, now))
      : singleLabelOptions(sampleDate.getFullYear() !== props.today.year);
    const sample = rangeMode
      ? [
          ...labelParts(nativeRange?.from ?? sampleDate, props.locale, formatOptions),
          { type: 'literal' as const, value: ' → ' },
          ...labelParts(
            nativeRange?.to ?? nativeRange?.from ?? sampleDate,
            props.locale,
            formatOptions,
          ),
        ]
      : labelParts(sampleDate, props.locale, formatOptions);
    const sizer = props.fitLabel ? [] : widestLabelParts(sample, props.locale, formatOptions),
      stacked = orientationOf(model, props) === 'vertical',
      showPresets = rangeMode && !!props.presets?.length;
    const presetList = () =>
      h.div
        .key('presets')
        .class(dateStyle.presets)
        .attrs({ 'data-slot': 'date-picker-presets', role: 'group', 'aria-label': 'Presets' })
        .children(
          (props.presets ?? []).map((preset, index) => {
            const active =
              selectedValue._tag === 'Range' &&
              Option.isSome(selectedValue.from) &&
              Option.isSome(selectedValue.to) &&
              !!preset.range.from &&
              !!preset.range.to &&
              key(selectedValue.from.value) === key(fromNative(preset.range.from)) &&
              key(selectedValue.to.value) === key(fromNative(preset.range.to));
            return h.button
              .attr('data-slot', 'date-picker-preset')
              .class(dateStyle.preset)
              .attrs({ type: 'button', 'aria-pressed': `${active}` })
              .on('click', M.ClickedPreset({ index }))
              .children(
                h.span
                  .attr('data-slot', 'date-picker-preset-label')
                  .class(dateStyle.presetLabel)
                  .children(
                    h.span
                      .attr('data-slot', 'date-picker-preset-sizer')
                      .class(dateStyle.presetSizer)
                      .attr('aria-hidden', 'true')
                      .children(preset.label),
                    h.span.children(preset.label),
                  ),
              );
          }),
        );
    const kind = timeModeOf(props),
      time = timeOf(model, props),
      range = timeRangeOf(model, props),
      timed = kind !== 'none',
      twoRows = timed && model.twoRows;
    const clearWanted =
      props.variant !== 'ghost' &&
      props.clearable !== false &&
      (hasValue || (kind === 'time' && !!time) || (kind === 'range' && !!range));
    const start = timeToMinutes(range?.start),
      end = timeToMinutes(range?.end),
      duration =
        start !== null && end !== null && end > start ? formatDuration(end - start) : undefined;
    const timeField = (name: TimeFieldName) =>
      TimeField(h, {
        key: `${kind}-${name}`,
        props: {
          ...(timeOptions(model, props, name) as Omit<
            TimeFieldProps,
            'id' | 'label' | 'placeholder' | 'icon'
          >),
          id: `${props.id}-${name}`,
          liveAnchorId: props.id,
          radius: props.radius,
          label: name === 'time' ? 'Time' : name === 'start' ? 'Start time' : 'End time',
          placeholder: name === 'time' ? 'Time' : name === 'start' ? 'Start' : 'End',
          size: props.size,
          icon: name === 'end' ? 'arrow-right' : 'clock',
          icons: props.icons,
          duration: name === 'end' ? duration : undefined,
        },
        onEmit: { Committed: ({ minutes }) => M.CommittedTime({ field: name, minutes }) },
      });
    const typedPreview = (() => {
      if (!props.typeable || !model.typedDate?.trim()) return;
      const parsed = parseDateInput(model.typedDate, props.mode ?? 'single', props.locale, now);
      return parsed ? fromSelected(parsed) : undefined;
    })();
    const calendarSelection = typedPreview ?? Option.getOrElse(model.draft, () => selectedValue);
    const args = Positioning.trackArgs(
      { side: 'bottom', align: 'start', sideOffset: 6, collisionPadding: 8 },
      {
        side: 'bottom',
        // Flip above when it doesn't fit below, never to the side, as
        // Foldkit's anchor does; the panel's max-height takes the rest.
        collisionAvoidance: Positioning.dropdownCollisionAvoidance,
        anchorSelector: `[id="${triggerId(props.id)}"]`,
      },
    );
    const shown = model.presence !== 'closed';
    return h.div
      .id(props.id)
      .class(dateStyle.root)
      .attrs({
        role: 'group',
        'aria-label': props.label,
        'data-slot': 'date-picker',
        'data-variant': props.variant ?? 'outline',
        'data-size': props.size ?? 'default',
        'data-radius': props.radius ?? 'rounded',
        'data-disabled': String(!!props.disabled),
        'data-clear-wanted': String(clearWanted),
        'data-time-kind': kind,
        'data-two-rows': String(twoRows),
        'data-ack-pending': String(model.ackPending),
        'data-ack-generation': String(model.ackGeneration),
        'data-external-open': props.open === undefined ? '' : String(props.open),
      })
      .onMount(RunDatePicker({}).pipe(Mount.map((event) => M.ReportedField({ event }))))
      .children(
        props.name
          ? h.input.key('form').attrs({
              type: 'hidden',
              name: props.name,
              value: formValue(
                native,
                kind === 'time' ? time : null,
                kind === 'range' ? range : null,
              ),
            })
          : null,
        h.div
          .key('date')
          .attr('data-slot', 'date-picker-date')
          .class(dateStyle.date)
          .children(
            props.typeable
              ? h.label
                  .key('typed-trigger')
                  .attrs({
                    for: triggerId(props.id),
                    'data-slot': 'date-picker-trigger',
                    'data-datepicker-segment': '',
                    'data-open': String(model.open),
                    'data-placeholder': String(!hasValue && !model.typedDate),
                  })
                  .class(dateStyle.typedTrigger)
                  .children(
                    props.variant !== 'ghost'
                      ? h.span
                          .key('icon')
                          .attr('data-slot', 'date-picker-icon')
                          .class(dateStyle.icon)
                          .attr('aria-hidden', 'true')
                          .children(Icon<Msg>('calendar', props.icons))
                      : null,
                    h.span
                      .key('label')
                      .attr('data-slot', 'date-picker-label')
                      .class(dateStyle.label)
                      .children(
                        h.span
                          .attr('data-slot', 'date-picker-placeholder-sizer')
                          .class(dateStyle.placeholderSizer)
                          .attr('aria-hidden', 'true')
                          .children((model.typedDate ?? (hasValue ? label : '')) || placeholder),
                        props.fitLabel
                          ? null
                          : h.span
                              .attr('data-slot', 'date-picker-label-sizer')
                              .class(dateStyle.labelSizer)
                              .attr('aria-hidden', 'true')
                              .children(
                                sizer.map((parts) =>
                                  h.span.children(parts.map((part) => h.span.children(part))),
                                ),
                              ),
                        h.input
                          .key('text')
                          .id(triggerId(props.id))
                          .attr('data-slot', 'date-picker-text')
                          .class(dateStyle.text)
                          .attrs({
                            type: 'text',
                            size: '1',
                            autocomplete: 'off',
                            spellcheck: 'false',
                            role: 'combobox',
                            'aria-label': props.label ?? placeholder,
                            'aria-expanded': `${shown}`,
                            'aria-haspopup': 'dialog',
                            'aria-controls': shown ? panelId(props.id) : undefined,
                            placeholder,
                          })
                          .disabled(!!props.disabled)
                          .value(model.typedDate ?? (hasValue ? label : ''))
                          .on('click', M.ClickedDateText())
                          .on('input', ({ value }) => M.UpdatedDateText({ text: value }))
                          .on(
                            'keydown',
                            ({ key: pressed, shift }) =>
                              pressed === 'Enter' ||
                              pressed === 'ArrowDown' ||
                              (pressed === 'Tab' && !shift && shown) ||
                              (pressed === 'Escape' && (shown || model.typedDate !== null))
                                ? M.PressedDateTextKey({ key: pressed })
                                : undefined,
                            { preventDefault: true },
                          ),
                      ),
                  )
              : h.button
                  .key('trigger')
                  .id(triggerId(props.id))
                  .class(dateStyle.trigger)
                  .attrs({
                    type: 'button',
                    'aria-expanded': `${model.open}`,
                    'aria-controls': shown ? panelId(props.id) : undefined,
                    'aria-haspopup': 'dialog',
                    'data-open': String(model.open),
                    'data-slot': 'date-picker-trigger',
                    'data-datepicker-segment': '',
                    'data-placeholder': String(!hasValue),
                    'aria-label': props.label ? `${props.label}: ${label}` : undefined,
                  })
                  .disabled(!!props.disabled)
                  .on('click', M.ClickedTrigger())
                  .children(
                    props.variant !== 'ghost'
                      ? h.span
                          .key('icon')
                          .attr('data-slot', 'date-picker-icon')
                          .class(dateStyle.icon)
                          .attr('aria-hidden', 'true')
                          .children(Icon<Msg>('calendar', props.icons))
                      : null,
                    h.span
                      .key('label')
                      .attr('data-slot', 'date-picker-label')
                      .class(dateStyle.label)
                      .children(
                        h.span.children(label),
                        props.fitLabel
                          ? null
                          : h.span
                              .attr('data-slot', 'date-picker-label-sizer')
                              .class(dateStyle.labelSizer)
                              .attr('aria-hidden', 'true')
                              .children(
                                sizer.map((parts) =>
                                  h.span.children(parts.map((part) => h.span.children(part))),
                                ),
                              ),
                        props.fitLabel
                          ? null
                          : h.span
                              .attr('data-slot', 'date-picker-placeholder-sizer')
                              .class(dateStyle.placeholderSizer)
                              .attr('aria-hidden', 'true')
                              .children(placeholder),
                      ),
                  ),
            shown
              ? h.div
                  .key('shield')
                  .attr('data-popup-backdrop', '')
                  .class(popupStyle.shield)
                  .attrs({
                    'aria-hidden': 'true',
                    'data-slot': 'popup-shield',
                    'data-shield-for': panelId(props.id),
                    'data-shield-anchor': props.id,
                  })
                  .on('click', M.ClickedBackdrop())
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
                      Mount.map((placement) => M.ChangedPlacement({ placement })),
                    ),
                  )
                  .children(
                    h.div
                      .id(panelId(props.id))
                      .attr('data-popup', '')
                      .class(`${popupStyle.panel} ${dateStyle.popup}`)
                      .attrs({
                        role: 'dialog',
                        'aria-label': props.label ?? (rangeMode ? 'Choose dates' : 'Choose a date'),
                        'data-slot': 'date-picker-popup',
                        'data-radius': props.radius === 'sharp' ? 'sharp' : 'rounded',
                        'data-initial-open': 'false',
                        'data-open': String(model.open),
                        'data-size': props.size ?? 'default',
                        'data-stacked': String(stacked),
                        'data-presets': String(showPresets),
                        'data-months': String(monthsOf(props)),
                        'data-placement': model.side,
                        'data-transition': model.presence === 'open' ? undefined : '',
                        'data-closed':
                          model.presence === 'entering' || model.presence === 'leaving'
                            ? ''
                            : undefined,
                        'data-leave': model.presence === 'leaving' ? '' : undefined,
                      })
                      .style({
                        maxHeight: 'var(--available-height)',
                        overflowY: 'auto',
                        overscrollBehavior: 'none',
                      })
                      .children(
                        h.div
                          .attr('data-slot', 'date-picker-content')
                          .class(dateStyle.content)
                          .onMount(
                            RunDatePanel({ pickerId: props.id }).pipe(
                              Mount.map((reason) => M.DismissedPanel({ reason })),
                            ),
                          )
                          .children(
                            showPresets && !stacked ? presetList() : null,
                            h.div
                              .key('calendar')
                              .attr('data-slot', 'date-picker-calendar')
                              .class(dateStyle.calendar)
                              .children(
                                Calendar(h, {
                                  key: String(model.openGeneration),
                                  props: {
                                    ...props.calendarProps,
                                    id: `${props.id}-calendar`,
                                    today: props.today,
                                    mode: props.mode ?? 'single',
                                    ...(props.mode !== 'range' ? { required: true } : {}),
                                    selected: calendarSelection,
                                    numberOfMonths: monthsOf(props),
                                    orientation: orientationOf(model, props),
                                    size: props.size,
                                    autoFocus: !props.typeable,
                                    month: model.month,
                                    radius: props.radius,
                                    icons: props.icons,
                                    locale: props.calendarProps?.locale ?? props.locale,
                                  },
                                  onEmit: {
                                    Selected: ({ selection }) =>
                                      M.SelectedCalendarDay({ selection }),
                                    MonthChanged: ({ month }) => M.ChangedCalendarMonth({ month }),
                                  },
                                }),
                              ),
                            showPresets && stacked ? presetList() : null,
                          ),
                      ),
                  )
              : null,
          ),
        timed && !twoRows
          ? h.span
              .key('time-divider')
              .attr('data-slot', 'date-picker-time-divider')
              .class(dateStyle.timeDivider)
              .attr('aria-hidden', 'true')
          : null,
        twoRows
          ? h.span
              .key('row-divider')
              .attr('data-slot', 'date-picker-row-divider')
              .class(dateStyle.rowDivider)
              .attr('aria-hidden', 'true')
          : null,
        timed
          ? h.span
              .key('times')
              .attr('data-slot', 'date-picker-times')
              .class(dateStyle.times)
              .children(
                kind === 'time' ? [timeField('time')] : [timeField('start'), timeField('end')],
              )
          : null,
        clearWanted || model.clearState === 'visible' || model.clearState === 'leaving'
          ? h.button
              .key('clear')
              .class(dateStyle.clear)
              .attrs({
                type: 'button',
                'data-clear-state': model.clearState,
                'data-clear-generation': String(model.clearGeneration),
                'data-slot': 'date-picker-clear',
                'data-datepicker-segment': '',
                'aria-label': 'Clear',
              })
              .disabled(!!props.disabled)
              .onMount(
                RunClearButton({}).pipe(Mount.map((generation) => M.ExitedClear({ generation }))),
              )
              .on('click', M.ClickedClear())
              .children(Icon<Msg>('x', props.icons))
          : null,
      );
  },
});
