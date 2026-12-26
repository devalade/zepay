import { cleanup, render } from "@testing-library/react"
import { definitions } from "@zepay/connectors"
import { CountryFlag } from "@zepay/kit/parts/marks"
import { afterEach, expect, it } from "vitest"

afterEach(cleanup)

it("has a flag for every country a provider works in", () => {
  const countries = [...new Set(definitions.flatMap((definition) => [...definition.capabilities.countries]))]
  const without = countries.filter((country) => {
    const { container, unmount } = render(<CountryFlag country={country} />)
    const drawn = container.querySelector("img") !== null
    unmount()
    return !drawn
  })
  expect(without).toEqual([])
})
