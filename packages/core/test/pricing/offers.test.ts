import { describe, expect, it } from "vitest"
import { currencyOffers } from "../../src/pricing/offers.ts"
import { price, snapshot } from "./fixtures.ts"

const rates = snapshot([
  ["USD", "1"],
  ["NGN", "1600"],
  ["XOF", "600"]
])

describe("the currencies a payment page offers", () => {
  it("puts every set currency first and conversion after it", () => {
    const offers = currencyOffers(
      [price({ currencyPrices: [["NGN", 80_000n], ["GHS", 1200n]] })],
      rates
    )

    expect(offers.slice(0, 2)).toEqual([
      { currency: "NGN", source: "set" },
      { currency: "GHS", source: "set" }
    ])
    expect(offers).toContainEqual({ currency: "USD", source: "converted" })
  })

  it("offers nothing else when conversion is off", () => {
    const offers = currencyOffers(
      [price({ currencyPrices: [["NGN", 80_000n]], convertOtherCurrencies: false })],
      rates
    )

    expect(offers).toEqual([{ currency: "NGN", source: "set" }])
  })

  it("drops conversion candidates when no rate is available", () => {
    const offers = currencyOffers([price({ currencyPrices: [["NGN", 80_000n]] })], undefined)

    expect(offers).toEqual([{ currency: "NGN", source: "set" }])
  })
})
