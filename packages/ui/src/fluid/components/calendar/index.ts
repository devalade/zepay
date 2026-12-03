import * as calStyle from './classes';
import { Command, Component, Mount, UiSchema, type View } from '@effect/ui';
import { Html } from '@effect/ui/html';
import { Effect, Option, Queue, Schema, Stream } from 'effect';
import { Button } from '../button';
import { Icon } from '../icons';
import { Tooltip } from '../tooltip';
import { TooltipGroup } from '../tooltip/group';
import { mountInteractions, type CalendarEvent } from './behaviour';
import {
  Day,
  compare,
  firstOfMonth,
  isEqual,
  key,
  lastOfMonth,
  ordinal,
  toNative,
} from './dates';
import { detailFor, hasDetail } from './day-detail';
import { gridKeys, initialFocus, nextFocus } from './focus';
import { bandSlice, monthGrid } from './grid';
import { createLabelFormatters, type Formatters, type Labels } from './labels';
import { dayState, type Matchers } from './matchers';
import {
  dayId,
  initialMonth,
  navigationTarget,
  selection as selectionOf,
  viewMonth,
  visibleMonths,
  type Options,
} from './navigation';
import {
  Selection,
  cancelSelection,
  none,
  picking,
  rangeBand,
  selectDay,
  selectedDay,
} from './selection';

export { Day, Selection };

/** A prop whose value is a function or a native value with no real Schema. */
const opaque = <T>() => Schema.declare((_: unknown): _ is T => true);

/** A line under a day's number, such as a price: text, or content drawn
 * with the calendar's builder. */
export type CalendarDetail =
  | string
  | number
  | false
  | null
  | undefined
  | ((h: Html.H<never>) => View.Content<never>);
export type CalendarDayDetail = (date: Date) => CalendarDetail;

export const CalendarProps = Schema.Struct({
  id: Schema.String,
  /** The day marked as today; it also seeds the shown month. */
  today: Day,
  /** Controlled: the selection to show. Leave it out and the calendar keeps
   * its own, starting from `defaultSelected`. */
  selected: Schema.optional(Selection),
  defaultSelected: Schema.optional(Selection),
  /** Controlled: the first month to show. Leave it out and the calendar
   * keeps its own, starting from `defaultMonth` or `today`. */
  month: Schema.optional(Day),
  defaultMonth: Schema.optional(Day),
  mode: Schema.optional(Schema.Literals(['single', 'range'])),
  required: Schema.optional(Schema.Boolean),
  min: Schema.optional(Schema.Number),
  max: Schema.optional(Schema.Number),
  booked: Schema.optional(opaque<Matchers>()),
  available: Schema.optional(opaque<Matchers>()),
  disabled: Schema.optional(opaque<Matchers>()),
  hidden: Schema.optional(opaque<Matchers>()),
  dir: Schema.optional(Schema.Literals(['ltr', 'rtl'])),
  startMonth: Schema.optional(Day),
  endMonth: Schema.optional(Day),
  showWeekNumber: Schema.optional(Schema.Boolean),
  weekStartsOn: Schema.optional(Schema.Number),
  ISOWeek: Schema.optional(Schema.Boolean),
  firstWeekContainsDate: Schema.optional(Schema.Number),
  fixedWeeks: Schema.optional(Schema.Boolean),
  numberOfMonths: Schema.optional(Schema.Literals([1, 2])),
  orientation: Schema.optional(Schema.Literals(['auto', 'horizontal', 'vertical'])),
  disableNavigation: Schema.optional(Schema.Boolean),
  hideNavigation: Schema.optional(Schema.Boolean),
  pagedNavigation: Schema.optional(Schema.Boolean),
  reverseMonths: Schema.optional(Schema.Boolean),
  size: Schema.optional(Schema.Literals(['default', 'compact'])),
  radius: Schema.optional(Schema.Literals(['rounded', 'pill', 'sharp'])),
  icons: Schema.optional(Schema.String),
  cellSize: Schema.optional(Schema.Number),
  fill: Schema.optional(Schema.Boolean),
  showOutsideDays: Schema.optional(Schema.Boolean),
  autoFocus: Schema.optional(Schema.Boolean),
  dayDetail: Schema.optional(opaque<CalendarDayDetail>()),
  locale: Schema.optional(Schema.String),
  labels: Schema.optional(opaque<Labels>()),
  formatters: Schema.optional(opaque<Formatters>()),
});
export type CalendarProps = typeof CalendarProps.Type;

export const CalendarModel = Schema.Struct({
  month: Day,
  selection: Selection,
  beforePick: Selection,
  focused: Schema.Option(Day),
  hovered: Schema.Option(Day),
  keyboard: Schema.Boolean,
  hasFocus: Schema.Boolean,
  layout: Schema.Literals(['horizontal', 'vertical']),
  committedEnd: Schema.Option(Day),
  commitGeneration: Schema.Number,
});
export type CalendarModel = typeof CalendarModel.Type;

const CalendarMessage = UiSchema.TaggedEnum({
  PressedDay: { date: Day },
  HoveredDay: { date: Schema.Option(Day) },
  FocusedDay: { date: Day, keyboard: Schema.Boolean },
  LeftCalendar: {},
  PressedPointer: {},
  PressedGridKey: { date: Day, key: Schema.String, shift: Schema.Boolean },
  CancelledPick: {},
  ClickedNavigation: { direction: Schema.Literals([-1, 1]) },
  ChangedLayout: { layout: Schema.Literals(['horizontal', 'vertical']) },
  CompletedWaitBeforeClearingCommit: { generation: Schema.Number },
});
type CalendarMessage = typeof CalendarMessage.Type;
export const CalendarEvents = UiSchema.TaggedEnum({
  /** The user picked: a whole selection, which a controlled parent stores. */
  Selected: { selection: Selection },
  /** The shown month moved, by the buttons or the keyboard. */
  MonthChanged: { month: Day },
});

/** Moves focus to a day the keyboard reached. */
export const FocusDay = Command.make(
  'FocusDay',
  { args: { id: Schema.String, date: Day } },
  ({ id, date }) =>
    Effect.sync(() => {
      if (typeof document !== 'undefined') document.getElementById(dayId(id, date))?.focus();
      return Component.noop;
    }),
);
/** A just-committed range end keeps its solid fill for a beat. */
const WaitBeforeClearingCommit = Command.make(
  'WaitBeforeClearingCommit',
  { args: { generation: Schema.Number } },
  ({ generation }) =>
    Effect.sleep('220 millis').pipe(
      Effect.as(CalendarMessage.CompletedWaitBeforeClearingCommit({ generation })),
    ),
);

/** The day hover, focus ring, month motion and two-month layout. */
export const RunCalendar = Mount.makeStream('RunCalendar', { args: {} }, (root: HTMLElement) =>
  Stream.callback<CalendarEvent>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => mountInteractions(root, (event) => Queue.offerUnsafe(queue, event))),
      (dispose) => Effect.sync(dispose),
    ),
  ),
);
const fromEvent = (event: CalendarEvent): CalendarMessage => {
  switch (event._tag) {
    case 'Hovered':
      return CalendarMessage.HoveredDay({ date: Option.fromNullishOr(event.date) });
    case 'Focused':
      return CalendarMessage.FocusedDay({ date: event.date, keyboard: event.keyboard });
    case 'Left':
      return CalendarMessage.LeftCalendar();
    case 'PointerInput':
      return CalendarMessage.PressedPointer();
    case 'LayoutChanged':
      return CalendarMessage.ChangedLayout({ layout: event.layout });
    case 'Cancel':
      return CalendarMessage.CancelledPick();
  }
};

/** The props as the shared helpers read them. */
const optionsOf = (props: CalendarProps): Options => ({
  ...props,
  controlled: props.selected !== undefined,
});

/** Fluid's calendar, after react-day-picker: one or two months, single or
 * range selection, booked and disabled days, keyboard grid navigation and
 * an animated hover and focus ring. */
export const Calendar = Html.component({
  name: 'FluidCalendar',
  props: CalendarProps,
  model: CalendarModel,
  message: CalendarMessage,
  events: CalendarEvents,
}).make({
  init: ({ props }) => ({
    month: initialMonth(props.defaultMonth ?? props.today, props),
    selection: props.defaultSelected ?? none(),
    beforePick: none(),
    focused: Option.none(),
    hovered: Option.none(),
    keyboard: false,
    hasFocus: false,
    layout: 'horizontal' as const,
    committedEnd: Option.none(),
    commitGeneration: 0,
  }),
  update: ($, message) => {
    const options = optionsOf($.props);
    // Records a new selection: kept unless controlled, reported either way,
    // with a just-committed range end held solid for a beat.
    const select = (model: CalendarModel, next: Selection, beforePick = model.beforePick) => {
      const current = selectionOf(model, options),
        hover = Option.getOrUndefined(model.hovered);
      const committed =
        picking(current) &&
        next._tag === 'Range' &&
        Option.isSome(next.to) &&
        hover &&
        (isEqual(next.to.value, hover) ||
          (Option.isSome(next.from) && isEqual(next.from.value, hover)))
          ? Option.some(hover)
          : Option.none<Day>();
      const generation = model.commitGeneration + 1;
      const step = $.set({
        ...model,
        selection: options.controlled ? model.selection : next,
        beforePick,
        committedEnd: committed,
        commitGeneration: generation,
      }).emit(CalendarEvents.Selected({ selection: next }));
      return Option.isSome(committed)
        ? step.run(WaitBeforeClearingCommit.make({ generation }))
        : step;
    };
    const cancel = (model: CalendarModel) => {
      const current = { selection: selectionOf(model, options), beforePick: model.beforePick },
        result = cancelSelection(current);
      return result === current
        ? $.set(model)
        : select({ ...model, hovered: Option.none() }, result.selection);
    };
    return CalendarMessage.match(message, {
      CompletedWaitBeforeClearingCommit: ({ generation }) =>
        generation === $.model.commitGeneration
          ? $.evolve({ committedEnd: Option.none() })
          : $.model,
      ChangedLayout: ({ layout }) => ($.model.layout === layout ? $.model : $.evolve({ layout })),
      PressedPointer: () => ($.model.keyboard ? $.evolve({ keyboard: false }) : $.model),
      LeftCalendar: () => $.evolve({ hovered: Option.none(), hasFocus: false, keyboard: false }),
      HoveredDay: ({ date }) =>
        Option.makeEquivalence<Day>(isEqual)($.model.hovered, date)
          ? $.model
          : $.evolve({ hovered: date }),
      FocusedDay: ({ date, keyboard }) =>
        $.evolve({
          focused: Option.some(date),
          hovered: Option.some(date),
          hasFocus: true,
          keyboard,
        }),
      PressedDay: ({ date }) => {
        const current = {
            selection: selectionOf($.model, options),
            beforePick: $.model.beforePick,
          },
          result = selectDay(current, date, options);
        return result === current
          ? $.model
          : select({ ...$.model, focused: Option.some(date) }, result.selection, result.beforePick);
      },
      CancelledPick: () => cancel($.model),
      ClickedNavigation: ({ direction }) => {
        const target = navigationTarget($.model, options, direction);
        if (!target) return $.model;
        return $.evolve({
          month: options.month ? $.model.month : target,
          hovered: Option.none(),
          committedEnd: Option.none(),
        }).emit(CalendarEvents.MonthChanged({ month: target }));
      },
      PressedGridKey: ({ date, key: pressed, shift }) => {
        if (pressed === 'Escape') return cancel($.model);
        const target = nextFocus(date, pressed, { ...options, shift });
        if (!target) return $.model;
        const months = visibleMonths($.model, options),
          inView = months.some(
            (month) => month.year === target.year && month.month === target.month,
          );
        const changeMonth = !inView && !options.disableNavigation;
        let month = firstOfMonth(target);
        if (options.startMonth && compare(month, firstOfMonth(options.startMonth)) < 0)
          month = firstOfMonth(options.startMonth);
        if (options.endMonth && compare(month, firstOfMonth(options.endMonth)) > 0)
          month = firstOfMonth(options.endMonth);
        const step = $.evolve({
          month: changeMonth && !options.month ? month : $.model.month,
          focused: Option.some(target),
          hovered: Option.some(target),
          keyboard: true,
          hasFocus: true,
        }).run(FocusDay.make({ id: $.props.id, date: target }));
        return changeMonth ? step.emit(CalendarEvents.MonthChanged({ month })) : step;
      },
    });
  },
  view: (h, model) => {
    const props = h.props;
    const options = optionsOf(props);
    type Msg = CalendarMessage;
    const M = CalendarMessage;
    const months = visibleMonths(model, options),
      grids = months.map((month) => monthGrid(month, props)),
      count = props.numberOfMonths ?? 1;
    const layout =
        count > 1
          ? props.orientation === undefined || props.orientation === 'auto'
            ? model.layout
            : props.orientation
          : 'horizontal',
      stacked = count > 1 && layout === 'vertical',
      twoUp = count > 1 && !stacked;
    const current = selectionOf(model, options),
      isPicking = props.mode === 'range' && picking(current),
      preview = Option.getOrUndefined(model.hovered),
      band = rangeBand(current, preview, props);
    const outsideHidden = count > 1 || props.showOutsideDays === false,
      locale = props.locale ?? 'en-US',
      cell = props.cellSize ?? (props.size === 'compact' ? 32 : 36);
    const labels = createLabelFormatters(locale);
    const customLabels = props.labels;
    const formatters = props.formatters;
    const inMonthDays = grids.flatMap((grid) =>
      grid.weeks.flatMap((week) =>
        week.days.filter(
          (date) => date.month === grid.month.month && date.year === grid.month.year,
        ),
      ),
    );
    const tabDate = initialFocus(
      inMonthDays,
      current,
      props.today,
      props,
      Option.getOrUndefined(model.focused),
    );
    const gridStart = grids[0] ? ordinal(grids[0].first) : 0;
    const nav = (directions: readonly (-1 | 1)[]) => {
      const navKey = directions.length === 2 ? 'pair' : directions[0]! < 0 ? 'previous' : 'next';
      return h.div
        .key(`nav-${navKey}`)
        .attr('data-slot', 'calendar-nav')
        .class(calStyle.nav(twoUp, directions[0] ?? 1, !!props.showWeekNumber))
        .attrs({ 'data-slot': 'calendar-nav', 'data-calendar-inert': '' })
        .children(
          TooltipGroup(h, {
            key: navKey,
            children: directions.map((direction) =>
              h.span
                .attr('data-slot', 'calendar-nav-slot')
                .class(calStyle.navSlot)
                .children(
                  Tooltip(h, {
                    key: direction < 0 ? 'previous' : 'next',
                    props: {
                      content: direction < 0 ? 'Previous month' : 'Next month',
                      radius: props.radius,
                    },
                    trigger: (element) =>
                      Button(h, {
                        element,
                        variant: 'ghost',
                        // Upstream's icon-compact: the chevron renders at 14px.
                        size: 'icon-compact',
                        radius: props.radius,
                        label:
                          direction < 0
                            ? (customLabels?.previousMonth ?? 'Go to the Previous Month')
                            : (customLabels?.nextMonth ?? 'Go to the Next Month'),
                        disabled: !navigationTarget(model, options, direction),
                        onPress: M.ClickedNavigation({ direction }),
                        className:
                          'relative z-[1] size-[min(var(--calendar-col),var(--cell-size))] p-0 [&>span:first-child]:bg-transparent! [&>span:first-child]:shadow-none! active:[&>span:first-child]:bg-active!',
                        children: [
                          Icon<Msg>('chevron-right', props.icons, {
                            className: calStyle.navChevron(direction, stacked, props.dir === 'rtl'),
                          }),
                        ],
                      }).attr('data-calendar-nav', direction < 0 ? 'previous' : 'next'),
                  }),
                ),
            ),
          }),
        );
    };
    const weekdays = (grid: (typeof grids)[number], visual = false) =>
      h.div
        .attr('data-slot', 'calendar-weekdays')
        .class(calStyle.weekdays)
        .attrs({
          'data-calendar-inert': '',
          'aria-hidden': visual ? 'true' : undefined,
          role: visual ? undefined : 'row',
        })
        .children(
          props.showWeekNumber
            ? h.span
                .attr('data-slot', 'calendar-week-number')
                .class(calStyle.weekNumber)
                .attrs(
                  visual
                    ? {}
                    : {
                        role: 'columnheader',
                        'aria-label': customLabels?.weekNumberHeader ?? 'Week Number',
                      },
                )
            : null,
          grid.weeks[0]!.days.map((date) =>
            h.span
              .attr('data-slot', 'calendar-weekday')
              .class(calStyle.weekday)
              .attrs(
                visual
                  ? {}
                  : {
                      role: 'columnheader',
                      'aria-label': customLabels?.weekday?.(toNative(date)) ?? labels.dayName(date),
                    },
              )
              .children(
                formatters?.weekday?.(toNative(date)) ?? labels.dayName(date, true).slice(0, 2),
              ),
          ),
        );
    const nodeForDay = (date: Day, grid: (typeof grids)[number]) => {
      const outside = date.month !== grid.month.month || date.year !== grid.month.year,
        rules = dayState(date, props),
        today = isEqual(date, props.today);
      const hidden =
        rules.hidden ||
        (outsideHidden && outside) ||
        (!!props.startMonth && compare(date, firstOfMonth(props.startMonth)) < 0) ||
        (!!props.endMonth && compare(date, lastOfMonth(props.endMonth)) > 0);
      const selected =
        props.mode === 'range'
          ? current._tag === 'Range' && selectedDay(current, date)
          : current._tag === 'Single' && isEqual(current.date, date);
      const from = current._tag === 'Range' ? Option.getOrUndefined(current.from) : undefined,
        to = current._tag === 'Range' ? Option.getOrUndefined(current.to) : undefined;
      const end =
        props.mode === 'range'
          ? (!!from && isEqual(from, date)) || (!isPicking && !!to && isEqual(to, date))
          : selected;
      const proposed =
        isPicking &&
        !!band &&
        !!preview &&
        isEqual(date, preview) &&
        (!from || !isEqual(date, from));
      const slice = bandSlice(date, grid, band, outsideHidden, hidden),
        n = ordinal(date),
        middle = !!band && n > ordinal(band.from) && n < ordinal(band.to);
      const detail = detailFor(props.dayDetail, date, outside),
        showDetail = hasDetail(detail),
        detailId = `${props.id}-detail-${key(date)}`;
      const modifiers = {
        selected,
        today,
        booked: rules.booked,
        disabled: rules.disabled,
        outside,
        hidden,
      };
      const committed =
        !isPicking &&
        end &&
        Option.isSome(model.committedEnd) &&
        isEqual(model.committedEnd.value, date);
      return h.div
        .key(key(date))
        .attr('data-slot', 'calendar-cell')
        .class(calStyle.cell)
        .attrs({
          role: 'gridcell',
          'aria-selected': `${selected}`,
          'data-day': key(date),
          'data-outside': String(outside),
          'data-hidden': String(hidden),
          'data-today': String(today),
        })
        .children(
          slice
            ? h.span
                .key('band')
                .attr('data-slot', 'calendar-range-band')
                .class(calStyle.band)
                .attrs({ 'data-slot': 'calendar-range-band', 'aria-hidden': 'true' })
                .style({
                  left: slice.left,
                  right: slice.right,
                  borderTopLeftRadius: `${slice.borderTopLeftRadius}px`,
                  borderBottomLeftRadius: `${slice.borderBottomLeftRadius}px`,
                  borderTopRightRadius: `${slice.borderTopRightRadius}px`,
                  borderBottomRightRadius: `${slice.borderBottomRightRadius}px`,
                })
            : null,
          hidden
            ? null
            : h.button
                .key('day')
                .id(dayId(props.id, date))
                .attr('data-slot', 'calendar-day')
                .class(calStyle.day)
                .attrs({
                  type: 'button',
                  'aria-label':
                    customLabels?.day?.(toNative(date), modifiers) ??
                    labels.dayLabel(date, modifiers),
                  tabindex: tabDate && isEqual(tabDate, date) ? '0' : '-1',
                  'data-date': key(date),
                  'data-calendar-index': outside ? undefined : String(n - gridStart),
                  'data-calendar-inert': rules.disabled ? '' : undefined,
                  'data-selected': String(end),
                  'data-booked': String(rules.booked),
                  'data-unavailable': String(rules.disabled),
                  'data-preview-end': String(proposed),
                  'data-range-middle': String(middle),
                  'data-committed': String(committed),
                  'aria-describedby': showDetail ? detailId : undefined,
                })
                .disabled(rules.disabled)
                .on('click', M.PressedDay({ date }), { preventDefault: true })
                .on(
                  'keydown',
                  ({ key: pressed, shift }) =>
                    gridKeys.some((value) => value === pressed) ||
                    (pressed === 'Escape' && isPicking)
                      ? M.PressedGridKey({ date, key: pressed, shift })
                      : undefined,
                  { preventDefault: true },
                )
                .children(
                  h.span
                    .attr('data-slot', 'calendar-number')
                    .class(calStyle.number)
                    .children(formatters?.day?.(toNative(date)) ?? String(date.day)),
                  showDetail
                    ? h.span
                        .key('detail')
                        .id(detailId)

                        .class(calStyle.dayDetail)
                        .attr('data-slot', 'calendar-day-detail')
                        .children(
                          typeof detail === 'function'
                            ? detail(h as unknown as Html.H<never>)
                            : String(detail),
                        )
                    : null,
                  today && !showDetail
                    ? h.span
                        .key('today')
                        .attr('data-slot', 'calendar-today-dot')
                        .class(calStyle.todayDot)
                        .attrs({ 'data-slot': 'calendar-today-dot', 'aria-hidden': 'true' })
                    : null,
                ),
        );
    };
    const rendered = grids.map((grid, index) => {
      const name = formatters?.caption?.(toNative(grid.month)) ?? labels.caption(grid.month),
        captionId = `${props.id}-caption-${index}`;
      const showNav = !props.hideNavigation && !props.disableNavigation;
      return h.div
        .key(`slot-${index}`)
        .attr('data-slot', 'calendar-month')
        .class(calStyle.month)
        .attrs({
          'data-slot': 'calendar-month',
          'data-month': key(grid.month),
          'data-display-index': String(index),
        })
        .children(
          h.div
            .attr('data-slot', 'calendar-caption')
            .class(calStyle.caption)
            .attrs({ 'data-slot': 'calendar-caption', 'data-calendar-inert': '' })
            .children(
              twoUp && index === 0 && showNav ? nav([-1]) : null,
              h.span
                .key('caption')
                .attr('data-slot', 'calendar-caption-layer')
                .class(calStyle.captionLayer)
                .children(
                  h.span
                    .attr('data-slot', 'calendar-caption-inner')
                    .class(calStyle.captionInner)
                    .children(
                      h.span
                        .attr('data-slot', 'calendar-caption-clip')
                        .class(calStyle.captionClip)
                        .children(
                          h.span
                            .key(key(grid.month))
                            .id(captionId)
                            .attr('data-slot', 'calendar-caption-text')
                            .class(calStyle.captionText)
                            .attrs({ role: 'status', 'aria-live': 'polite' })
                            .children(name),
                          h.span
                            .key('outgoing')
                            .attr('data-slot', 'calendar-caption-outgoing')
                            .class(calStyle.captionOutgoing)
                            .attr('aria-hidden', 'true'),
                        ),
                    ),
                ),
              showNav && !stacked
                ? twoUp
                  ? index === grids.length - 1
                    ? nav([1])
                    : null
                  : nav([-1, 1])
                : null,
            ),
          h.div
            .attr('data-slot', 'calendar-grid')
            .class(calStyle.grid)
            .attrs({
              'data-slot': 'calendar-grid',
              role: 'grid',
              'aria-label': customLabels?.month?.(toNative(grid.month)) ?? name,
              'aria-labelledby': captionId,
              'aria-multiselectable': props.mode === 'range' ? 'true' : undefined,
            })
            .children(
              h.div

                .class(calStyle.weeks)
                .attr('data-slot', 'calendar-weeks')
                .children(
                  h.div
                    .key(key(grid.month))
                    .attr('data-slot', 'calendar-weeks-panel')
                    .class(calStyle.weeksPanel)
                    .attr('role', 'rowgroup')
                    .children(
                      stacked
                        ? h.div
                            .key('sr')
                            .attr('data-slot', 'calendar-sr-only')
                            .class(calStyle.srOnly)
                            .children(weekdays(grid))
                        : weekdays(grid).key('weekdays'),
                      h.div
                        .key('days')
                        .attr('data-slot', 'calendar-days')
                        .class(calStyle.days)
                        .style(
                          twoUp && !props.fill
                            ? {
                                minHeight: `${Math.max(...grids.map((item) => item.weeks.length)) * cell}px`,
                              }
                            : {},
                        )
                        .children(
                          grid.weeks.map((week) =>
                            h.div
                              .key(key(week.days[0]!))
                              .attr('data-slot', 'calendar-week')
                              .class(calStyle.week)
                              .attr('role', 'row')
                              .children(
                                props.showWeekNumber
                                  ? h.div
                                      .key('week-number')
                                      .attr('data-slot', 'calendar-week-number')
                                      .class(calStyle.weekNumber)
                                      .attrs({
                                        'data-calendar-inert': '',
                                        role: 'rowheader',
                                        'aria-label':
                                          customLabels?.weekNumber?.(week.week) ??
                                          `Week ${week.week}`,
                                      })
                                      .children(
                                        formatters?.weekNumber?.(week.week) ?? String(week.week),
                                      )
                                  : null,
                                week.days.map((date) => nodeForDay(date, grid)),
                              ),
                          ),
                        ),
                    ),
                  h.div
                    .key('outgoing')
                    .attr('data-slot', 'calendar-weeks-outgoing')
                    .class(calStyle.weeksOutgoing)
                    .attr('aria-hidden', 'true'),
                ),
            ),
        );
    });
    return h.div
      .id(props.id)
      .attr('data-slot', 'calendar-root')
      .class(calStyle.root)
      .attrs({
        'data-slot': 'calendar-root',
        'data-size': props.size ?? 'default',
        'data-radius': props.radius ?? 'rounded',
        'data-number-months': String(count),
        'data-orientation': props.orientation ?? 'auto',
        'data-layout': layout,
        'data-fill': String(!!props.fill),
        'data-week-numbers': String(!!props.showWeekNumber),
        'data-picking': String(isPicking),
        'data-nav-hidden': String(!!props.hideNavigation || !!props.disableNavigation),
        'data-range-complete': String(
          props.mode === 'range' &&
            current._tag === 'Range' &&
            Option.isSome(current.from) &&
            Option.isSome(current.to),
        ),
        'data-view-month': key(viewMonth(model, options)),
        'data-keyboard': String(model.keyboard && model.hasFocus),
        'data-focused': Option.isSome(model.focused) ? key(model.focused.value) : '',
        'data-auto-focus': String(!!props.autoFocus),
        'data-range-start':
          current._tag === 'Range' && Option.isSome(current.from) ? key(current.from.value) : '',
        'data-hovered': Option.isSome(model.hovered) ? key(model.hovered.value) : '',
        'data-band-from': band ? key(band.from) : '',
        'data-band-to': band ? key(band.to) : '',
        'data-commit-generation': String(model.commitGeneration),
        'data-cell-size': String(cell),
        'data-commit-end': Option.isSome(model.committedEnd) ? key(model.committedEnd.value) : '',
        dir: props.dir ?? 'ltr',
      })
      .style({ '--cell-size': `${cell}px` })
      .onMount(RunCalendar({}).pipe(Mount.map(fromEvent)))
      .children(
        h.div

          .class(calStyle.body)
          .attr('data-slot', 'calendar')
          .children(
            h.div

              .class(calStyle.months)
              .attr('data-slot', 'calendar-months')
              .children(
                stacked && grids[0]
                  ? h.div
                      .key('sticky')
                      .attr('data-slot', 'calendar-sticky-weekdays')
                      .class(calStyle.stickyWeekdays)
                      .attr('data-calendar-inert', '')
                      .children(weekdays(grids[0], true))
                  : null,
                stacked && !props.hideNavigation && !props.disableNavigation
                  ? h.div
                      .key('stacked-nav')
                      .attr('data-slot', 'calendar-stacked-nav')
                      .class(calStyle.stackedNav)
                      .children(nav([-1, 1]))
                  : null,
                h.div
                  .key('strip')
                  .attr('data-slot', 'calendar-strip')
                  .class(calStyle.strip)
                  .style(
                    stacked && !props.hideNavigation && !props.disableNavigation
                      ? calStyle.stackedMask
                      : {},
                  )
                  .children(
                    h.div
                      .key('layers')
                      .attr('data-slot', 'calendar-hover-layers')
                      .class(calStyle.hoverLayers)
                      .attr('aria-hidden', 'true'),
                    rendered,
                  ),
              ),
          ),
      );
  },
});
