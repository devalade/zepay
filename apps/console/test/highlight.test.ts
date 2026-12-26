import { expect, it } from "vitest"
import { highlight } from "#domain/highlight.ts"
import type { CodeLanguage } from "#domain/highlight.ts"

const kindsIn = (code: string, language: CodeLanguage) => highlight(code, language).flatMap(({ kind, text }) => (kind === undefined ? [] : [`${kind} ${text}`]))

it("never changes the code it colours", () => {
  const code = 'const { url } = await zepay.checkout({\n  returnTo: "https://your-app.com/thanks" // back\n})\n'
  expect(highlight(code, "javascript").map(({ text }) => text).join("")).toBe(code)
})

it("does not take an address in a string for a comment", () => {
  expect(kindsIn('returnTo: "https://your-app.com" // back', "javascript")).toEqual(["key returnTo", 'string "https://your-app.com"', "comment // back"])
})

it("reads a terminal command and the JSON it sends", () => {
  expect(kindsIn(`curl https://zepay.test/v1 \\\n  -d '{ "id": "user_123" }'`, "shell")).toEqual(["keyword curl", "option -d", 'key "id"', 'string "user_123"'])
})
