import { Schema } from 'effect';

const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

/** A local calendar date: year, month 1-12 and day within the month. The
 * shape of Foldkit's `CalendarDate`, so values pass between the ports. */
export const Day = Schema.Struct({
  year: Schema.Int,
  month: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 })),
  day: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 31 })),
}).check(
  Schema.makeFilter(({ year, month, day }) =>
    day <= daysInMonth(year, month) ? undefined : 'invalid calendar date',
  ),
);
export type Day = typeof Day.Type;

const unsafe = (year: number, month: number, day: number): Day => ({ year, month, day });
/** A validated date; throws on February 30, month 13 or day 0. */
export const day = (year: number, month: number, date: number): Day =>
  Schema.decodeSync(Day)({ year, month, day: date });

/** Days since 1970-01-01, by UTC arithmetic: no time of day and no DST. */
export const ordinal = (value: Day): number =>
  Math.round(Date.UTC(value.year, value.month - 1, value.day) / 86_400_000);
const fromOrdinal = (n: number): Day => {
  const date = new Date(n * 86_400_000);
  return unsafe(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
};

export const fromNative = (date: Date): Day =>
  unsafe(date.getFullYear(), date.getMonth() + 1, date.getDate());
export const toNative = (value: Day): Date => new Date(value.year, value.month - 1, value.day);
export const addDays = (value: Day, n: number): Day =>
  n === 0 ? value : fromOrdinal(ordinal(value) + n);
/** Clamps the day to the target month's length: January 31 plus one month
 * is February 28 or 29. */
export const addMonths = (value: Day, n: number): Day => {
  const total = value.year * 12 + (value.month - 1) + n;
  const year = Math.floor(total / 12);
  const month = (((total % 12) + 12) % 12) + 1;
  return unsafe(year, month, Math.min(value.day, daysInMonth(year, month)));
};
export const addYears = (value: Day, n: number): Day => addMonths(value, n * 12);
export const firstOfMonth = (value: Day): Day => unsafe(value.year, value.month, 1);
export const lastOfMonth = (value: Day): Day =>
  unsafe(value.year, value.month, daysInMonth(value.year, value.month));
export const isEqual = (left: Day, right: Day): boolean =>
  left.year === right.year && left.month === right.month && left.day === right.day;

export const dayNumber = (date: Date): number =>
  Number.isNaN(date.getTime()) ? NaN : ordinal(fromNative(date));
export const compare = (left: Day, right: Day): number => ordinal(left) - ordinal(right);
/** 0 for Sunday through 6 for Saturday. */
export const weekday = (value: Day): number => new Date(ordinal(value) * 86_400_000).getUTCDay();
export function startOfWeek(value: Day, weekStartsOn = 0): Day {
  return addDays(value, -((weekday(value) - weekStartsOn + 7) % 7));
}
export const key = (value: Day): string =>
  `${String(value.year).padStart(4, '0')}-${String(value.month).padStart(2, '0')}-${String(value.day).padStart(2, '0')}`;
/** The date a `key` names, or `undefined` for anything else. */
export const fromKey = (text: string | undefined): Day | undefined => {
  const match = text?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return;
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return month >= 1 && month <= 12 && date >= 1 && date <= daysInMonth(year, month)
    ? unsafe(year, month, date)
    : undefined;
};
