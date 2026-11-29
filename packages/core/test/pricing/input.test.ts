import { describe, expect, it } from "vitest"
import { mainCurrencyOf, priceDraftIssues, productDraftIssues } from "../../src/pricing/input.ts"

const draft = (options: Partial<Parameters<typeof priceDraftIssues>[0]> = {}) => ({
  type: "one_time" as const,
  interval: undefined,
  convertOtherCurrencies: true,
  currencyPrices: [{ currency: "NGN" as const, amountMinor: 80_000n }],
  ...options
})

describe("a price draft", () => {
  it("accepts a one-time price with one currency price", () => {
    expect(priceDraftIssues(draft())).toEqual([])
  })

  it("requires an interval on a recurring price and forbids one otherwise", () => {
    expect(priceDraftIssues(draft({ type: "recurring" }))).toEqual([
      { path: ["interval"], message: "a recurring price needs month or year" }
    ])
    expect(priceDraftIssues(draft({ type: "recurring", interval: "month" }))).toEqual([])
    expect(priceDraftIssues(draft({ type: "one_time", interval: "year" }))).toEqual([
      { path: ["interval"], message: "a one-time price has no interval" }
    ])
  })

  it("requires at least one currency price and a positive amount", () => {
    expect(priceDraftIssues(draft({ currencyPrices: [] }))).toEqual([
      { path: ["currency_prices"], message: "set at least one currency price" }
    ])
    expect(
      priceDraftIssues(draft({ currencyPrices: [{ currency: "NGN", amountMinor: 0n }] }))
    ).toEqual([{ path: ["currency_prices", "0", "amount"], message: "must be greater than zero" }])
  })

  it("refuses the same currency twice", () => {
    expect(
      priceDraftIssues(
        draft({
          currencyPrices: [
            { currency: "NGN", amountMinor: 100n },
            { currency: "NGN", amountMinor: 200n }
          ]
        })
      )
    ).toEqual([{ path: ["currency_prices", "1", "currency"], message: "duplicates NGN" }])
  })
})

describe("a product draft", () => {
  it("accepts a name on its own", () => {
    expect(productDraftIssues({ name: "Ledger", description: undefined, imageUrl: undefined })).toEqual([])
  })

  it("refuses an empty or overlong name, a long description and a bad image URL", () => {
    expect(productDraftIssues({ name: "  ", description: undefined, imageUrl: undefined })).toEqual([
      { path: ["name"], message: "must not be empty" }
    ])
    expect(
      productDraftIssues({ name: "x".repeat(121), description: undefined, imageUrl: undefined })
    ).toEqual([{ path: ["name"], message: "must be at most 120 characters" }])
    expect(
      productDraftIssues({ name: "Ledger", description: "x".repeat(2001), imageUrl: undefined })
    ).toEqual([{ path: ["description"], message: "must be at most 2000 characters" }])
    expect(
      productDraftIssues({ name: "Ledger", description: undefined, imageUrl: "ledger.png" })
    ).toEqual([{ path: ["imageUrl"], message: "must be an http or https URL" }])
  })
})

describe("the main currency of a replaced price", () => {
  const ngn = { currency: "NGN" as const, amountMinor: 1n }
  const usd = { currency: "USD" as const, amountMinor: 1n }

  it("keeps the current main currency while it is still offered", () => {
    expect(mainCurrencyOf("NGN", [usd, ngn])).toBe("NGN")
  })

  it("moves to the first new currency when the main one is gone", () => {
    expect(mainCurrencyOf("NGN", [usd])).toBe("USD")
  })

  it("takes the first created currency when there was none", () => {
    expect(mainCurrencyOf(undefined, [usd, ngn])).toBe("USD")
  })
})
