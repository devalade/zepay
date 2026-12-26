import { Option, Schema } from "effect"

/**
 * Reads one filter from an address. A value the page does not know is dropped,
 * so an old or mistyped link still opens.
 */
export const known = <A>(schema: Schema.ConstraintDecoder<A>): ((value: unknown) => A | undefined) => {
  const decode = Schema.decodeUnknownOption(schema)
  return (value) => Option.getOrUndefined(decode(value))
}

export const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined)

const isDay = /^\d{4}-\d{2}-\d{2}$/u

export const day = (value: unknown): string | undefined => (typeof value === "string" && isDay.test(value) ? value : undefined)

/** The filters of a page as they stand in an address. */
export interface Address {
  readonly [name: string]: string | undefined
}

/** Addresses hold plain words, never JSON. */
export const parseSearch = (search: string): Address => Object.fromEntries(new URLSearchParams(search))

export const printSearch = (search: Address): string => {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(search)) {
    if (value !== undefined) {
      params.set(name, value)
    }
  }
  const printed = params.toString()
  return printed === "" ? "" : `?${printed}`
}
