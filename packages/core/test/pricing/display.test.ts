import { describe, expect, it } from "vitest"
import { Result } from "effect"
import { RatesUnavailable, makeMoney } from "@zepay/domain"
import type { CurrencyCode } from "@zepay/domain"
import { displayAmount } from "../../src/pricing/display.ts"
import { at, price, snapshot } from "./fixtures.ts"

const rates = snapshot([
  ["USD", "1"],
  ["NGN", "1600"],
  ["XOF", "600"],
  ["EUR", "0.92"],
  ["KWD", "0.31"]
])

const money = (result: ReturnType<typeof displayAmount>) => Result.getOrThrow(result)

describe("a currency price the seller set", () => {
  it("is used exactly, with no rate and no rounding", () => {
    const result = money(displayAmount(price({ currencyPrices: [["NGN", 80_000n]] }), "NGN", rates))

    expect(result.amount).toEqual(makeMoney(80_000n, "NGN"))
    expect(result.source).toBe("set")
    expect(result.rate).toBeUndefined()
    expect(result.rateAsOf).toBeUndefined()
  })

  it("wins over conversion even when a rate would have rounded otherwise", () => {
    const withBoth = price({ currencyPrices: [["NGN", 80_000n], ["USD", 1234n]] })
    const result = money(displayAmount(withBoth, "USD", rates))

    expect(result.amount).toEqual(makeMoney(1234n, "USD"))
    expect(result.source).toBe("set")
  })
})

describe("converting the main currency", () => {
  it("uses the cross rate through USD and rounds to a charm price", () => {
    const result = money(displayAmount(price({ currencyPrices: [["NGN", 80_000n]] }), "USD", rates))

    expect(result.amount).toEqual(makeMoney(99n, "USD"))
    expect(result.source).toBe("converted")
    expect(result.rate).toBe("0.000625")
    expect(result.rateAsOf).toEqual(at)
  })

  it("rounds XOF to a whole 500 francs and never to zero", () => {
    const result = money(displayAmount(price({ currencyPrices: [["NGN", 10_000n]] }), "XOF", rates))

    expect(result.amount).toEqual(makeMoney(500n, "XOF"))
  })

  it("rounds a three-decimal currency to whole dinars", () => {
    const result = money(
      displayAmount(price({ currencyPrices: [["USD", 1000n]], mainCurrency: "USD" }), "KWD", rates)
    )

    expect(result.amount).toEqual(makeMoney(3000n, "KWD"))
  })

  it("keeps a whole-unit price when it is already close to clean", () => {
    const result = money(
      displayAmount(price({ currencyPrices: [["USD", 1100n]], mainCurrency: "USD" }), "EUR", rates)
    )

    expect(result.amount).toEqual(makeMoney(1000n, "EUR"))
  })

  it("refuses the currency when the seller turned conversion off", () => {
    const result = displayAmount(
      price({ currencyPrices: [["NGN", 80_000n]], convertOtherCurrencies: false }),
      "USD",
      rates
    )

    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result) && result.failure._tag === "CurrencyNotOffered") {
      expect(result.failure.currency).toBe("USD")
    }
  })

  it("refuses conversion when no rate snapshot exists", () => {
    const result = displayAmount(price({ currencyPrices: [["NGN", 80_000n]] }), "USD", undefined)

    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) {
      expect(result.failure).toBeInstanceOf(RatesUnavailable)
    }
  })

  it("refuses conversion when the display currency has no quote", () => {
    const result = displayAmount(price({ currencyPrices: [["GHS", 5000n]], mainCurrency: "GHS" }), "USD", rates)

    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) {
      expect(result.failure).toBeInstanceOf(RatesUnavailable)
    }
  })
})

describe("properties", () => {
  const amounts = [1n, 7n, 99n, 500n, 10_000n, 80_000n, 123_456_789n]
  const currencies: ReadonlyArray<CurrencyCode> = ["NGN", "GHS", "KES", "ZAR", "XOF", "XAF", "EUR", "USD", "GBP", "JPY", "KWD"]

  it("never returns a negative amount", () => {
    for (const amount of amounts) {
      for (const main of currencies) {
        for (const display of currencies) {
          for (const convert of [true, false]) {
            const result = displayAmount(
              price({ currencyPrices: [[main, amount]], mainCurrency: main, convertOtherCurrencies: convert }),
              display,
              rates
            )
            if (Result.isSuccess(result)) {
              expect(result.success.amount.amount >= 0n, `${amount} ${main}->${display}`).toBe(true)
            }
          }
        }
      }
    }
  })

  it("always returns the set amount untouched when one exists", () => {
    for (const amount of amounts) {
      for (const currency of currencies) {
        const result = money(
          displayAmount(
            price({ currencyPrices: [[currency, amount], ["USD", 999n]], mainCurrency: currency }),
            currency,
            rates
          )
        )
        expect(result.amount).toEqual(makeMoney(amount, currency))
        expect(result.source).toBe("set")
      }
    }
  })

  it("is deterministic: the same input always gives the same amount and rate", () => {
    for (const amount of amounts) {
      for (const display of currencies) {
        const subject = price({ currencyPrices: [["NGN", amount]] })
        const first = displayAmount(subject, display, rates)
        const second = displayAmount(subject, display, rates)
        expect(first).toEqual(second)
      }
    }
  })
})
