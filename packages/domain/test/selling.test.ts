import { expect, it } from "@effect/vitest"
import { sellerCountryFrom } from "../src/index.ts"

it("keeps a two-letter country and falls back to the default otherwise", () => {
  expect(sellerCountryFrom("GH")).toBe("GH")
  expect(sellerCountryFrom("NG")).toBe("NG")
  expect(sellerCountryFrom(undefined)).toBe("NG")
  expect(sellerCountryFrom("")).toBe("NG")
  expect(sellerCountryFrom("gh")).toBe("NG")
  expect(sellerCountryFrom("GHA")).toBe("NG")
})
