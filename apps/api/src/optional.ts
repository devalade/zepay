/**
 * A mutable view of a readonly domain type. Optional properties are assigned
 * one at a time so a value that is absent stays absent instead of being written
 * as an explicit `undefined`, which `exactOptionalPropertyTypes` rejects.
 */
export type Mutable<T> = { -readonly [K in keyof T]: T[K] }
