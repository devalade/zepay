import { describe, expect, it } from "vitest"
import { sameNumber } from "../src/parts/money-field.tsx"

describe("sameNumber", () => {
  it.each([
    [2_500_000n, "NGN", "XOF", 25_000n],
    [25_000n, "XOF", "NGN", 2_500_000n],
    [1999n, "USD", "EUR", 1999n]
  ] as const)("keeps %s when %s becomes %s", (value, from, to, kept) => {
    expect(sameNumber(value, from, to)).toBe(kept)
  })

  it("stays empty when nothing was typed", () => {
    expect(sameNumber(undefined, "NGN", "XOF")).toBeUndefined()
  })
})
