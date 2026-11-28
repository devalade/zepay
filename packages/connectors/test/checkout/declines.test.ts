import { expect, it } from "@effect/vitest"
import { checkoutDeclineTable, declineCodeFor } from "../../src/checkout/index.ts"

it.each(checkoutDeclineTable)("maps $responseCode to $declineCode", ({ responseCode, declineCode }) => {
  expect(declineCodeFor(responseCode)).toBe(declineCode)
})

it("falls back to generic_decline for an unpublished code", () => {
  expect(declineCodeFor("99999")).toBe("generic_decline")
})

it("falls back to generic_decline for an empty code", () => {
  expect(declineCodeFor("")).toBe("generic_decline")
})
