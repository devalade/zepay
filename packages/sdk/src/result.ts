import type { ZepayError } from "./error.ts"

export type Result<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: ZepayError }

/** Turns a result into what the caller sees: the value, or a rejected promise. */
export const settle = <Value>(result: Result<Value>): Promise<Value> =>
  result.ok ? Promise.resolve(result.value) : Promise.reject(result.error)
