import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { play, players, standingOf, verdictOf } from "../src/landing/play.ts"
import { Rehearsal } from "../src/landing/Rehearsal.tsx"
import { render as renderPage } from "../src/landing/render.tsx"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("a payment played out", () => {
  it("stops at the first provider that works, and asks nobody after it", () => {
    const moments = play(new Set(["fedapay"]))
    const end = moments.at(-1)
    expect(end).toEqual({ player: 1, answer: "paid" })
    expect(players.map((_, player) => standingOf(player, end))).toEqual(["silent", "paid", "spared"])
    expect(verdictOf(moments, end)).toEqual({ lead: "Paid with KkiaPay.", rest: "On the second try." })
  })

  it("says so when nobody could take it", () => {
    const moments = play(new Set(players.map(({ brand }) => brand)))
    expect(verdictOf(moments, moments.at(-1)).lead).toBe("Not paid.")
  })

  it("answers a switch", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
    render(<Rehearsal />)
    expect(screen.getByText("Paid with KkiaPay.")).toBeTruthy()
    await userEvent.setup().click(screen.getByRole("switch", { name: "KkiaPay is working" }))
    expect(screen.getByText("Paid with FeexPay.")).toBeTruthy()
  })
})

it("is a whole page before any script runs", () => {
  const html = renderPage()
  expect(html).toContain("Paid with KkiaPay.")
  expect(html).toContain("PayPlus Africa")
  expect(html).not.toContain("Simulator")
  expect(html).toContain('href="/login"')
  expect(html).toContain('href="/demo"')
})
