import { DateTime } from "effect"
import { describe, expect, it } from "vitest"
import { countLabel, relativeLabel } from "../src/primitives.ts"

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

  it("takes an irregular plural, and none for zero", () => {
    expect(countLabel(0, "country", "countries")).toBe("0 countries")
    expect(countLabel(1, "country", "countries")).toBe("1 country")
    expect(countLabel(4, "country", "countries")).toBe("4 countries")
  })
})

describe("relativeLabel", () => {
  const now = DateTime.makeUnsafe("2026-11-30T12:00:00Z")

  it("counts recent moments in relative time", () => {
    expect(relativeLabel(DateTime.makeUnsafe("2026-11-30T11:58:00Z"), now)).toBe("2 mins ago")
    expect(relativeLabel(DateTime.makeUnsafe("2026-11-28T12:00:00Z"), now)).toBe("2 days ago")
  })

  it("shows a plain date for older moments without ago", () => {
    expect(relativeLabel(DateTime.makeUnsafe("2026-10-30T12:00:00Z"), now)).toBe("2026-10-30")
  })
})
