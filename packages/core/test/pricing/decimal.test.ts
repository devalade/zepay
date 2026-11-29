import { describe, expect, it } from "vitest"
import { Option } from "effect"
import { decimalText, parseDecimal, ratioText } from "../../src/pricing/decimal.ts"

const text = (value: string): string => Option.getOrThrow(parseDecimal(value)).units.toString()

describe("exact decimal parsing", () => {
  it("reads a whole number and a fraction without floating point", () => {
    expect(text("1600")).toBe("1600")
    expect(Option.getOrThrow(parseDecimal("1600")).scale).toBe(0)
    expect(text("0.000657")).toBe("657")
    expect(Option.getOrThrow(parseDecimal("0.000657")).scale).toBe(6)
    expect(text("12.5")).toBe("125")
    expect(Option.getOrThrow(parseDecimal("12.5")).scale).toBe(1)
  })

  it("refuses a rate that is zero, negative or not a number", () => {
    for (const value of ["0", "0.0", "-1", "1e3", "", ".5", "1.", "rate"]) {
      expect(Option.isNone(parseDecimal(value)), value).toBe(true)
    }
  })

  it("round-trips a cleaned text form", () => {
    expect(decimalText({ units: 125n, scale: 1 })).toBe("12.5")
    expect(decimalText({ units: 1600n, scale: 0 })).toBe("1600")
    expect(decimalText({ units: 1000n, scale: 3 })).toBe("1")
  })

  it("renders a ratio with at most twelve decimals and trims zeros", () => {
    expect(ratioText({ numerator: 1n, denominator: 1n })).toBe("1")
    expect(ratioText({ numerator: 1600n, denominator: 1n })).toBe("1600")
    expect(ratioText({ numerator: 1n, denominator: 1600n })).toBe("0.000625")
  })
})
