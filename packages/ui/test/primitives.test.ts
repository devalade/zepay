import { describe, expect, it } from "vitest"
import { countLabel } from "../src/primitives.ts"

describe("countLabel", () => {
  it("keeps the noun singular for one", () => {
    expect(countLabel(1, "payment")).toBe("1 payment")
    expect(countLabel(1, "attempt")).toBe("1 attempt")
    expect(countLabel(1, "payout")).toBe("1 payout")
  })

  it("pluralizes the noun for more than one", () => {
    expect(countLabel(2, "payment")).toBe("2 payments")
    expect(countLabel(2, "approval")).toBe("2 approvals")
    expect(countLabel(1000, "payment")).toBe("1,000 payments")
  })
})
