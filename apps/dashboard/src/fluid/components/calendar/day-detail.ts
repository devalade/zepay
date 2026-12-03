import { ordinal, toNative, type Day } from './dates';

const cache = new WeakMap<object, Map<number, unknown>>();
/** Memoize the pure date projection, then build fresh content in the
 * current view. A new function identity invalidates the projection. */
export function detailFor<D>(
  project: ((date: Date) => D) | undefined,
  date: Day,
  outside: boolean,
): D | undefined {
  if (!project || outside) return;
  let entries = cache.get(project);
  if (!entries) {
    entries = new Map();
    cache.set(project, entries);
  }
  const n = ordinal(date);
  if (!entries.has(n)) entries.set(n, project(toNative(date)));
  return entries.get(n) as D;
}
export const hasDetail = (detail: unknown): boolean =>
  detail !== null && detail !== undefined && detail !== false && detail !== '';
