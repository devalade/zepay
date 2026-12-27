import { expect, it } from "vitest"
import { arrivalOf } from "../src/parts/tell-screen.ts"

const home = "https://zepay.test/"

it("knows where a visit came from", () => {
  expect(arrivalOf("https://www.google.com/search?q=private", home)).toEqual({ source: "google.com" })
  expect(arrivalOf("", home)).toEqual({ source: "direct" })
  expect(arrivalOf("https://t.co/x", `${home}?utm_source=x&utm_medium=social&utm_campaign=launch`)).toEqual({
    source: "x",
    medium: "social",
    campaign: "launch"
  })
  expect(arrivalOf("", `${home}?ref=producthunt`)).toEqual({ source: "producthunt" })
})

it("does not count a move between Zepay's own pages", () => {
  expect(arrivalOf(home, `${home}login`)).toBeUndefined()
})
