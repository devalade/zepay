import { describe, expect, it } from "vitest"
import source from "../wrangler.jsonc?raw"

/**
 * JSONC allows a repeated key and the parser silently keeps the last one, so a
 * second `triggers` block dropped the daily archive cron without any error. This
 * scanner reads the file the way the parser would, but remembers every key it
 * has already seen in the same object.
 */
const duplicateKeys = (text: string): ReadonlyArray<string> => {
  const seen: Array<Set<string>> = []
  const duplicates: Array<string> = []
  const endOfString = (from: number): number => {
    let cursor = from + 1
    while (cursor < text.length) {
      const character = text[cursor]
      if (character === "\\") {
        cursor += 2
        continue
      }
      if (character === '"') {
        return cursor + 1
      }
      cursor += 1
    }
    return text.length
  }
  const skipTrivia = (from: number): number => {
    let cursor = from
    while (cursor < text.length) {
      const character = text[cursor]
      if (character === " " || character === "\n" || character === "\r" || character === "\t") {
        cursor += 1
        continue
      }
      if (character === "/" && text[cursor + 1] === "/") {
        const newline = text.indexOf("\n", cursor)
        cursor = newline < 0 ? text.length : newline + 1
        continue
      }
      if (character === "/" && text[cursor + 1] === "*") {
        const close = text.indexOf("*/", cursor + 2)
        cursor = close < 0 ? text.length : close + 2
        continue
      }
      return cursor
    }
    return cursor
  }

  let index = 0
  while (index < text.length) {
    index = skipTrivia(index)
    const character = text[index]
    if (character === undefined) {
      break
    }
    if (character === '"') {
      const end = endOfString(index)
      const literal = text.slice(index, end)
      const object = seen.at(-1)
      if (object !== undefined && text[skipTrivia(end)] === ":") {
        // Every key in a wrangler config is a plain word, so no unescaping here.
        const key = literal.slice(1, -1)
        if (object.has(key)) {
          duplicates.push(key)
        }
        object.add(key)
      }
      index = end
      continue
    }
    if (character === "{" || character === "[") {
      seen.push(new Set())
      index += 1
      continue
    }
    if (character === "}" || character === "]") {
      seen.pop()
      index += 1
      continue
    }
    index += 1
  }
  return duplicates
}

const cronLists = (text: string): ReadonlyArray<ReadonlyArray<string>> =>
  [...text.matchAll(/"crons"\s*:\s*\[([^\]]*)\]/g)].map((match) =>
    (match[1] ?? "")
      .split(",")
      .map((entry) => entry.trim().replaceAll('"', ""))
      .filter((entry) => entry.length > 0)
  )

describe("the worker configuration", () => {
  it("declares no duplicate key, so no block can shadow another", () => {
    expect(duplicateKeys(source), "apps/api/wrangler.jsonc repeats an object key").toEqual([])
  })

  it("keeps the daily archive and the workflow sweep on one cron schedule", () => {
    const lists = cronLists(source)
    expect(lists).toHaveLength(1)
    expect(lists[0]).toEqual(["10 0 * * *", "*/5 * * * *", "0 3 * * *"])
  })
})
