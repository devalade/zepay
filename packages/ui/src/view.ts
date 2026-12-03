import type { View } from "@effect/ui"

/** Any view value, keeping the services its children require.
 * `View.Children<M>` carries the library's `any` requirement default, so a
 * wrapper typed with this preserves requirements instead of erasing them. */
export type AnyInput<M> = View.Children<M>[number] | View.Children<M>

/** The services a wrapper's children require, without erasing them to `any`. */
export type Requirements<M, C> = C extends View.Content<M, infer R>
  ? R
  : C extends View.Children<M, infer R>
    ? R
    : never
