import { cleanup, render } from "@testing-library/react"
import { definitions } from "@zepay/connectors"
import { currencyCodes, mobileMoneyProviders } from "@zepay/domain"
import { afterEach, describe, expect, it } from "vitest"
import { BrandMark, CurrencyMark, MethodMark } from "../src/parts/marks.tsx"

afterEach(cleanup)

describe("marks", () => {
  it("shows an official image for every provider, except the simulator", () => {
    const missing = definitions
      .filter(({ logo }) => logo !== "simulator")
      .filter(({ logo }) => render(<BrandMark brand={logo} />).container.querySelector("img") === null)
    expect(missing).toEqual([])
  })

  it("never draws a logo it does not have", () => {
    const { container } = render(<BrandMark brand="unheard-of" name="Unheard of" />)
    expect(container.querySelector("img, svg")).toBeNull()
    expect(container.textContent).toBe("U")
  })

  it("shows every network with an image or a letter", () => {
    for (const provider of mobileMoneyProviders) {
      const { container } = render(<MethodMark method={{ _tag: "mobile_money", provider, phoneNumber: "+22997000000" }} />)
      expect(container.querySelector("img") !== null || container.textContent !== "").toBe(true)
    }
  })

  it("letters the currencies several countries share and flags the others", () => {
    const lettered = currencyCodes.filter((currency) => render(<CurrencyMark currency={currency} />).container.querySelector("img") === null)
    expect(lettered.toSorted()).toEqual(["EUR", "XAF", "XOF"])
  })
})
