import { describe, expect, it } from "vitest"
import { phoneOf } from "../src/domain/wallets.ts"

describe("phoneOf", () => {
  it.each([
    ["BJ", "01 97 12 34 56", "+2290197123456"],
    ["BJ", "+229 97 12 34 56", "+22997123456"],
    ["BJ", "2290197123456", "+2290197123456"],
    ["KE", "0712 345 678", "+254712345678"],
    ["KE", "00254712345678", "+254712345678"],
    ["CI", "07 07 12 34 56", "+2250707123456"],
    ["SN", "77 123 45 67", "+221771234567"]
  ])("reads a %s number typed as %s", (country, typed, whole) => {
    expect(phoneOf(country, typed)).toBe(whole)
  })

  it.each([
    ["BJ", "97 12 34"],
    ["BJ", "+225 07 07 12 34 56"],
    ["NG", ""]
  ])("refuses a number that is not from %s: %s", (country, typed) => {
    expect(phoneOf(country, typed)).toBeUndefined()
  })
})
