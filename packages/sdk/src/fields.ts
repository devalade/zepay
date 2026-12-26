interface JsonObject {
  readonly [name: string]: Json
}

export type Json = string | number | boolean | null | JsonObject | ReadonlyArray<Json>

/** Text the merchant attached to a record, under names they chose. */
export interface Metadata {
  readonly [name: string]: string
}

const isJson = (value: unknown): value is Json => {
  switch (typeof value) {
    case "string":
    case "number":
    case "boolean":
      return true
    case "object":
      return value === null || Object.values(value).every(isJson)
    case "bigint":
    case "symbol":
    case "undefined":
    case "function":
      return false
  }
}

const isList = (value: Json | undefined): value is ReadonlyArray<Json> => Array.isArray(value)

export const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !isList(value)

const isMissing = (value: Json | undefined): value is null | undefined => value === null || value === undefined

/**
 * Reads one JSON object field by field. A field that is not what it should be
 * is written down in `problems` instead of stopping, so the caller learns about
 * all of them at once.
 */
export class Fields {
  readonly #object: JsonObject
  readonly #path: string
  readonly #problems: Array<string>

  constructor(value: Json | undefined, path: string, problems: Array<string>) {
    this.#object = isObject(value) ? value : {}
    this.#path = path
    this.#problems = problems
    if (!isObject(value)) {
      problems.push(path === "" ? "the answer" : path)
    }
  }

  #at(name: string): string {
    return this.#path === "" ? name : `${this.#path}.${name}`
  }

  #wrong(name: string): void {
    this.#problems.push(this.#at(name))
  }

  text(name: string): string {
    const value = this.#object[name]
    if (typeof value === "string") {
      return value
    }
    this.#wrong(name)
    return ""
  }

  maybeText(name: string): string | undefined {
    return isMissing(this.#object[name]) ? undefined : this.text(name)
  }

  flag(name: string): boolean {
    const value = this.#object[name]
    if (typeof value === "boolean") {
      return value
    }
    this.#wrong(name)
    return false
  }

  count(name: string): number {
    const value = this.#object[name]
    if (typeof value === "number") {
      return value
    }
    this.#wrong(name)
    return 0
  }

  /** Amounts travel as text, because JSON numbers are not exact in every language. */
  amount(name: string): number {
    const value = Number(this.text(name))
    if (Number.isSafeInteger(value)) {
      return value
    }
    this.#wrong(name)
    return 0
  }

  date(name: string): Date {
    const value = new Date(this.text(name))
    if (Number.isNaN(value.getTime())) {
      this.#wrong(name)
    }
    return value
  }

  maybeDate(name: string): Date | undefined {
    return isMissing(this.#object[name]) ? undefined : this.date(name)
  }

  child(name: string): Fields {
    return new Fields(this.#object[name], this.#at(name), this.#problems)
  }

  maybeChild(name: string): Fields | undefined {
    return isMissing(this.#object[name]) ? undefined : this.child(name)
  }

  list<Item>(name: string, read: (item: Fields) => Item): Array<Item> {
    const value = this.#object[name]
    if (!isList(value)) {
      this.#wrong(name)
      return []
    }
    return value.map((item, index) => read(new Fields(item, `${this.#at(name)}.${index}`, this.#problems)))
  }

  /** Every text field, for a record whose names the merchant chose. */
  texts(): Metadata {
    return Object.fromEntries(
      Object.entries(this.#object).flatMap(([name, value]) => (typeof value === "string" ? [[name, value]] : []))
    )
  }
}

export type Read<Value> = (fields: Fields) => Value

export type Reading<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly problems: ReadonlyArray<string> }

export const readAs = <Value>(value: Json | undefined, read: Read<Value>): Reading<Value> => {
  const problems: Array<string> = []
  const result = read(new Fields(value, "", problems))
  return problems.length === 0 ? { ok: true, value: result } : { ok: false, problems }
}

export const parseJson = (text: string): Json | undefined => {
  try {
    const value: unknown = JSON.parse(text)
    return isJson(value) ? value : undefined
  } catch {
    return undefined
  }
}
