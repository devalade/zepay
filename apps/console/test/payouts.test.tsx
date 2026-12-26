import { screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { openAt } from "./open.tsx"

describe("payouts", () => {
  it("sends money after one check of the number", async () => {
    const { user } = await openAt("/payouts")
    await user.click(await screen.findByRole("link", { name: "Send money" }))
    const form = await screen.findByRole("dialog", { name: "Send money" })

    await user.type(within(form).getByRole("textbox", { name: "Amount" }), "25000")
    await user.click(within(form).getByRole("button", { name: /^Send/ }))
    expect(within(form).getByText(/^Enter a number from Nigeria/)).toBeTruthy()

    await user.click(within(form).getByRole("combobox", { name: "Country" }))
    await user.click(await screen.findByRole("option", { name: "Benin" }))
    await user.click(within(form).getByRole("combobox", { name: "Network" }))
    await user.click(await screen.findByRole("option", { name: "Moov" }))
    await user.type(within(form).getByRole("textbox", { name: "Phone number" }), "01 95 44 33 22")
    await user.click(within(form).getByRole("button", { name: /^Send XOF 25,000/ }))

    const check = await screen.findByRole("dialog", { name: /^Send XOF 25,000/ })
    expect(within(check).getByText("+2290195443322")).toBeTruthy()
    await user.click(within(check).getByRole("button", { name: "Send it" }))

    expect(await screen.findByRole("article", { name: "Payout to +2290195443322" })).toBeTruthy()
  })

  it("says why one failed and fills it in to send again", async () => {
    const { user } = await openAt("/payouts?show=failed")
    await user.click(await screen.findByRole("link", { name: /Fatou Diop/ }))
    const record = await screen.findByRole("article", { name: "Payout to Fatou Diop" })
    expect(within(record).getByText(/No wallet has this number on this network/)).toBeTruthy()

    await user.click(within(record).getByRole("link", { name: "Send it again" }))
    const form = await screen.findByRole("dialog", { name: "Send it again" })
    expect(within(form).getByRole("textbox", { name: "Phone number" })).toHaveProperty("value", "+221771234567")
  })
})

describe("searching payouts", () => {
  it("counts what it found, and keeps the search when that is nothing", async () => {
    const { user } = await openAt("/payouts?q=fatou")
    expect(await screen.findByRole("heading", { name: /^1 payout found\./ })).toBeTruthy()

    await user.type(screen.getByRole("searchbox", { name: "Find a payout" }), " nobody")
    expect(await screen.findByRole("heading", { name: /^0 payouts found\./ })).toBeTruthy()
    expect(screen.getByRole("searchbox", { name: "Find a payout" })).toHaveProperty("value", "fatou nobody")
  })
})

describe("reconciliation", () => {
  it("says what each side has, and settles a difference with a note", async () => {
    const { user } = await openAt("/payouts/reconciliation")
    await user.click(await screen.findByRole("link", { name: /Different amount/ }))
    const record = await screen.findByRole("article", { name: "Different amount" })
    expect(within(record).getByText(/Zepay has NGN 8,000\.00/)).toBeTruthy()

    await user.click(within(record).getByRole("button", { name: "Mark as settled" }))
    const form = await screen.findByRole("dialog", { name: "Settle this difference" })
    await user.type(within(form).getByRole("textbox"), "They took a fee out of it.")
    await user.click(within(form).getByRole("button", { name: "Mark as settled" }))

    expect(await screen.findByRole("heading", { name: /^4 differences to look at/ })).toBeTruthy()
  })
})
