import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { operatorTokenMatches } from "../src/auth/operator.ts"

const matches = (configured: string | undefined, presented: string): Promise<boolean> =>
  Effect.runPromise(operatorTokenMatches(configured, presented))

describe("operator token", () => {
  it("refuses when the secret is unset or empty", async () => {
    expect(await matches(undefined, "operator-test-token")).toBe(false)
    expect(await matches("", "operator-test-token")).toBe(false)
  })

  it("accepts only the exact token", async () => {
    expect(await matches("operator-test-token", "operator-test-token")).toBe(true)
    expect(await matches("operator-test-token", "operator-test-toke")).toBe(false)
    expect(await matches("operator-test-token", "operator-test-token ")).toBe(false)
  })
})
