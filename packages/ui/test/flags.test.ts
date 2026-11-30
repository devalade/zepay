import { describe, expect, it } from "vitest"
import { countryOfCurrency } from "../src/flags.ts"

describe("countryOfCurrency", () => {
  it("maps a currency to its own country flag", () => {
    expect(countryOfCurrency("NGN", undefined)).toBe("NG")
    expect(countryOfCurrency("USD", "NG")).toBe("US")
    expect(countryOfCurrency("EUR", "NG")).toBe("EU")
  })

  it("uses the merchant's country for a shared franc it uses", () => {
    expect(countryOfCurrency("XOF", "BJ")).toBe("BJ")
    expect(countryOfCurrency("XOF", "sn")).toBe("SN")
    expect(countryOfCurrency("XAF", "GA")).toBe("GA")
  })

  it("falls back to the shared franc's default country", () => {
    expect(countryOfCurrency("XOF", "NG")).toBe("CI")
    expect(countryOfCurrency("XOF", undefined)).toBe("CI")
    expect(countryOfCurrency("XAF", "SN")).toBe("CM")
    expect(countryOfCurrency("XAF", undefined)).toBe("CM")
  })

  it("returns nothing for a currency without a flag", () => {
    expect(countryOfCurrency("JPY", "JP")).toBeUndefined()
    expect(countryOfCurrency("KWD", undefined)).toBeUndefined()
  })
})
