import { describe, expect, it } from "vitest"
import { CurrencyItem, countryOfCurrency } from "../src/flags.ts"

describe("countryOfCurrency", () => {
  it("maps a currency to its own country flag", () => {
    expect(countryOfCurrency("NGN")).toBe("NG")
    expect(countryOfCurrency("USD")).toBe("US")
    expect(countryOfCurrency("JPY")).toBe("JP")
    expect(countryOfCurrency("GBP")).toBe("GB")
  })

  it("gives a shared currency no single country", () => {
    expect(countryOfCurrency("XOF")).toBeUndefined()
    expect(countryOfCurrency("XAF")).toBeUndefined()
    expect(countryOfCurrency("EUR")).toBeUndefined()
  })

  it("returns nothing for a currency without a flag", () => {
    expect(countryOfCurrency("KWD")).toBe("KW")
    expect(countryOfCurrency("XXX")).toBeUndefined()
  })
})

describe("CurrencyItem", () => {
  it("carries the currency so the select draws its mark", () => {
    expect(CurrencyItem("NGN")).toEqual({ value: "NGN", label: "NGN", currency: "NGN" })
  })
})
