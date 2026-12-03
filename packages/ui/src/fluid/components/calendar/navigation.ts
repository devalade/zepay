import { addMonths, compare, firstOfMonth, key, type Day as CalendarDay } from './dates';
import { none, type Selection, type SelectionOptions } from './selection';
import type { FocusOptions } from './focus';

export type Orientation = 'auto' | 'horizontal' | 'vertical';
export interface Options extends SelectionOptions, FocusOptions {
  readonly numberOfMonths?: 1 | 2;
  readonly orientation?: Orientation;
  readonly controlled?: boolean;
  readonly selected?: Selection;
  /** A supplied month is controlled; init.month seeds the local month. */
  readonly month?: CalendarDay;
  readonly disableNavigation?: boolean;
  readonly hideNavigation?: boolean;
  readonly pagedNavigation?: boolean;
  readonly reverseMonths?: boolean;
}
/** What the month helpers read from a calendar's state. */
export interface MonthState {
  readonly month: CalendarDay;
  readonly selection: Selection;
}
/** DayPicker clamps the initial first month so the requested view fits the bounds. */
export function initialMonth(
  month: CalendarDay,
  options: Pick<Options, 'startMonth' | 'endMonth' | 'numberOfMonths'>,
): CalendarDay {
  let value = firstOfMonth(month);
  if (
    options.endMonth &&
    compare(addMonths(value, (options.numberOfMonths ?? 1) - 1), firstOfMonth(options.endMonth)) > 0
  )
    value = addMonths(firstOfMonth(options.endMonth), 1 - (options.numberOfMonths ?? 1));
  if (options.startMonth && compare(value, firstOfMonth(options.startMonth)) < 0)
    value = firstOfMonth(options.startMonth);
  return value;
}
export const selection = (model: MonthState, options: Options): Selection =>
  options.controlled ? (options.selected ?? none()) : model.selection;
export function viewMonth(model: MonthState, options: Options): CalendarDay {
  let month = firstOfMonth(options.month ?? model.month);
  if (
    options.month &&
    options.endMonth &&
    compare(addMonths(month, (options.numberOfMonths ?? 1) - 1), firstOfMonth(options.endMonth)) > 0
  )
    month = addMonths(firstOfMonth(options.endMonth), 1 - (options.numberOfMonths ?? 1));
  if (options.startMonth && compare(month, firstOfMonth(options.startMonth)) < 0)
    month = firstOfMonth(options.startMonth);
  return month;
}
export function visibleMonths(model: MonthState, options: Options): readonly CalendarDay[] {
  const first = viewMonth(model, options);
  const months = Array.from({ length: options.numberOfMonths ?? 1 }, (_, index) =>
    addMonths(first, index),
  ).filter((month) => !options.endMonth || compare(month, firstOfMonth(options.endMonth)) <= 0);
  return options.reverseMonths ? [...months].reverse() : months;
}
export function navigationTarget(
  model: MonthState,
  options: Options,
  direction: -1 | 1,
): CalendarDay | undefined {
  if (options.disableNavigation) return;
  const month = viewMonth(model, options),
    count = options.numberOfMonths ?? 1;
  if (direction < 0 && options.startMonth && compare(month, firstOfMonth(options.startMonth)) <= 0)
    return;
  if (
    direction > 0 &&
    options.endMonth &&
    compare(addMonths(month, count), firstOfMonth(options.endMonth)) > 0
  )
    return;
  let target = addMonths(month, direction * (options.pagedNavigation ? count : 1));
  if (options.startMonth && compare(target, firstOfMonth(options.startMonth)) < 0)
    target = firstOfMonth(options.startMonth);
  if (options.endMonth && compare(target, firstOfMonth(options.endMonth)) > 0)
    target = firstOfMonth(options.endMonth);
  return target;
}
export const dayId = (id: string, date: CalendarDay): string => `${id}-day-${key(date)}`;
