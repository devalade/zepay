import { it, expect } from "@effect/vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { renderErrorsMarkdown } from "../src/errors/docs.ts"

it("keeps docs/errors.md generated from the taxonomy", () => {
  const checkedIn = readFileSync(join(import.meta.dirname, "../../../docs/errors.md"), "utf8")
  expect(checkedIn).toBe(renderErrorsMarkdown())
})
