import { describe, expect, it } from "vitest"
import { countryOfPhone, knownCountry, paymentCountries, walletCountries } from "../../src/routing/country.ts"
import { cardMethod, country, mobileMoneyMethod } from "./fixtures.ts"

describe("the country of a phone number", () => {
  it.each([
    ["+229 01 97 12 34 56", "BJ"],
    ["0022997123456", "BJ"],
    ["2290197123456", "BJ"],
    ["22997123456", "BJ"],
    ["+225 07 07 12 34 56", "CI"],
    ["+27 82 123 4567", "ZA"],
    ["254712345678", "KE"]
  ])("reads %s as %s", (number, expected) => {
    expect(countryOfPhone(number)).toBe(expected)
  })

  it.each([
    ["a local number in Ghana", "0241234567"],
    ["a local number in Benin", "0197123456"],
    ["a local number that starts like a calling code", "22901234"],
    ["a code shared by several countries", "+1 415 555 0100"],
    ["nothing", ""]
  ])("does not guess from %s", (_name, number) => {
    expect(countryOfPhone(number)).toBeUndefined()
  })
})

describe("the countries of a payment", () => {
  const seller = country("NG")

  it("follows the wallet for mobile money, wherever the shopper is", () => {
    expect(paymentCountries(mobileMoneyMethod("+2290197123456"), "FR", seller)).toEqual({
      eligibility: "BJ",
      origin: "BJ"
    })
  })

  it("uses the shopper's country when the number does not say", () => {
    expect(paymentCountries(mobileMoneyMethod("0197123456"), "BJ", seller).eligibility).toBe("BJ")
  })

  it("keeps the seller's country for who can take a card, and learns by the shopper's", () => {
    expect(paymentCountries(cardMethod, "FR", seller)).toEqual({ eligibility: "NG", origin: "FR" })
  })

  it.each([undefined, "", "XX", "T1", "France"])("falls back to the seller's country for %s", (shopper) => {
    expect(paymentCountries(cardMethod, shopper, seller).origin).toBe("NG")
  })

  it("accepts a country in small letters", () => {
    expect(knownCountry(" bj ")).toBe("BJ")
  })
})

describe("the countries a wallet may be in", () => {
  it("is the shopper's own when it uses the currency", () => {
    expect(walletCountries("XOF", "BJ", country("NG"))).toEqual(["BJ"])
  })

  it("is every country of the currency for a shopper elsewhere", () => {
    const countries = walletCountries("XOF", "FR", country("NG"))
    expect(countries).toContain("BJ")
    expect(countries).toContain("CI")
  })
})
