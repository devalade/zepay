export const write = (line: string): void => {
  process.stdout.write(`${line}\n`)
}

export const writeAll = (lines: ReadonlyArray<string>): void => {
  process.stdout.write(`${lines.join("\n")}\n`)
}

export const slugOf = (seed: string): string => {
  const slug = seed
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
  return slug.length === 0 ? "zepay" : slug
}

export const required = (value: string | undefined, what: string): string => {
  if (value === undefined || value.length === 0) {
    throw new Error(`the API answered without ${what}`)
  }
  return value
}

export const positiveInt = (raw: string | undefined, fallback: number, what: string): number => {
  if (raw === undefined) {
    return fallback
  }
  const value = Number.parseInt(raw, 10)
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${what} must be a positive integer, got ${raw}`)
  }
  return value
}

export const sleep = (ms: number): Promise<void> =>
  new Promise<void>((resolveSleep) => {
    setTimeout(resolveSleep, ms)
  })
