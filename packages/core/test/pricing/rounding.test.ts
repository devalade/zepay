import { describe, expect, it } from "vitest"
import { Option } from "effect"
import { currencyCodes } from "@zepay/domain"
import { cleanAmount, roundingRules } from "../../src/pricing/rounding.ts"
import { countryCurrencies, displayCurrencyFor, normalizeCurrency } from "../../src/pricing/market.ts"

describe("the conversion rounding table", () => {
  it("rounds every currency to its documented step", () => {
    expect(cleanAmount(12_345n, "NGN")).toBe(10_000n)
    expect(cleanAmount(16_000n, "NGN")).toBe(20_000n)
    expect(cleanAmount(749n, "XOF")).toBe(500n)
    expect(cleanAmount(750n, "XOF")).toBe(1000n)
    expect(cleanAmount(7400n, "KES")).toBe(5000n)
    expect(cleanAmount(7600n, "KES")).toBe(10_000n)
    expect(cleanAmount(149n, "GHS")).toBe(100n)
    expect(cleanAmount(151n, "GHS")).toBe(200n)
    expect(cleanAmount(149n, "ZAR")).toBe(100n)
    expect(cleanAmount(151n, "ZAR")).toBe(200n)
    expect(cleanAmount(140n, "JPY")).toBe(100n)
    expect(cleanAmount(160n, "JPY")).toBe(200n)
    expect(cleanAmount(2499n, "KWD")).toBe(2000n)
    expect(cleanAmount(2501n, "KWD")).toBe(3000n)
  })

  it("picks the closer of the whole unit and the charm price", () => {
    expect(cleanAmount(1073n, "USD")).toBe(1099n)
    expect(cleanAmount(1098n, "USD")).toBe(1099n)
    expect(cleanAmount(1099n, "USD")).toBe(1099n)
    expect(cleanAmount(1101n, "USD")).toBe(1100n)
    expect(cleanAmount(1049n, "EUR")).toBe(1000n)
    expect(cleanAmount(1050n, "EUR")).toBe(1099n)
    expect(cleanAmount(1n, "GBP")).toBe(100n)
  })

  it("never rounds a positive amount to zero", () => {
    for (const currency of currencyCodes) {
      for (const amount of [1n, 7n, 99n, 101n]) {
        expect(cleanAmount(amount, currency), `${currency} ${amount}`).toBeGreaterThan(0n)
      }
      expect(cleanAmount(0n, currency)).toBe(0n)
      expect(cleanAmount(-5n, currency)).toBe(0n)
    }
  })
})

describe("the display currency of a shopper", () => {
  it("maps a supported country to its currency", () => {
    expect(displayCurrencyFor("NG", Option.none())).toBe("NGN")
    expect(displayCurrencyFor("bj", Option.none())).toBe("XOF")
    expect(displayCurrencyFor("FR", Option.none())).toBe("EUR")
    expect(displayCurrencyFor("KE", Option.none())).toBe("KES")
  })

  it("falls back to USD for an unknown or missing country", () => {
    expect(displayCurrencyFor("ZZ", Option.none())).toBe("USD")
    expect(displayCurrencyFor(undefined, Option.none())).toBe("USD")
  })

  it("lets the shopper's own pick win over the country", () => {
    expect(displayCurrencyFor("NG", Option.some("EUR"))).toBe("EUR")
  })

  it("normalizes a currency the shopper typed in any case", () => {
    expect(Option.getOrThrow(normalizeCurrency("ngn"))).toBe("NGN")
    expect(Option.getOrThrow(normalizeCurrency("Xof"))).toBe("XOF")
    expect(Option.isNone(normalizeCurrency("ABC"))).toBe(true)
    expect(Option.isNone(normalizeCurrency(""))).toBe(true)
  })

  it("lists only currencies the platform supports", () => {
    for (const currency of countryCurrencies.values()) {
      expect(currencyCodes).toContain(currency)
      expect(roundingRules[currency]).toBeDefined()
    }
  })
})
