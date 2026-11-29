import { expect, it } from "@effect/vitest"
import { publishableKeyProblem } from "../src/api/live.ts"

it("only lets a publishable key reach the browser", () => {
  expect(publishableKeyProblem("pk_test_0123456789abcdef0123456789abcdef")).toBeUndefined()
  expect(publishableKeyProblem(" pk_live_0123456789abcdef ")).toBeUndefined()
  expect(publishableKeyProblem("")).toContain("without a publishable key")
  expect(publishableKeyProblem("sk_test_0123456789abcdef0123456789abcdef")).toContain("not publishable")
})
