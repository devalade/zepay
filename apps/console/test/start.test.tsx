import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { openAt } from "./open.tsx"

describe("a new seller", () => {
  it("is led from a name to a product to a first payment", async () => {
    const { user, router } = await openAt("/?mock=new")
    expect(await screen.findByRole("heading", { name: /4 steps left/ })).toBeTruthy()
    expect(screen.queryByRole("link", { name: "Open the payment page" })).toBeNull()

    await user.click(screen.getByRole("button", { name: "Name it" }))
    const form = await screen.findByRole("dialog", { name: "Name your business" })
    expect(within(form).getByLabelText("Name")).toHaveProperty("value", "")
    await user.type(within(form).getByLabelText("Name"), "Boutique Awa")
    await user.click(within(form).getByRole("button", { name: "Save name" }))

    expect(await screen.findByRole("heading", { name: /3 steps left/ })).toBeTruthy()
    expect(screen.getAllByText("Boutique Awa").length).toBeGreaterThan(0)
    await user.click(screen.getByRole("link", { name: "Create product" }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/products/new"))
  })
})

describe("settings", () => {
  it("keeps a large-payment limit, and refuses one without an amount", async () => {
    const { user } = await openAt("/settings?mock=new")
    await user.click(await screen.findByRole("button", { name: "Edit the fraud rules" }))
    const form = await screen.findByRole("dialog", { name: "What looks like fraud?" })
    await user.click(within(form).getByRole("button", { name: /^(Set a limit|Another currency)$/ }))
    await user.click(within(form).getByRole("button", { name: "Save rules" }))
    expect(within(form).getByText(/^Enter an amount/)).toBeTruthy()

    const fields = within(form).getAllByRole("textbox", { name: /^Above, in/ })
    await user.type(fields.at(-1) ?? form, "250000")
    await user.click(within(form).getByRole("button", { name: "Save rules" }))
    expect(await screen.findByText(/250,000/)).toBeTruthy()
  })

  it("blocks a phone number", async () => {
    const { user } = await openAt("/settings")
    await user.click(await screen.findByRole("button", { name: "Edit who can never pay" }))
    const form = await screen.findByRole("dialog", { name: "Who can never pay?" })
    await user.clear(within(form).getByLabelText("Phone numbers"))
    await user.type(within(form).getByLabelText("Phone numbers"), "+2348031234567{Enter}+2348031234567{Enter}+22997001122")
    await user.click(within(form).getByRole("button", { name: "Save list" }))
    expect(await screen.findByText(/2 phone numbers/)).toBeTruthy()
  })
})
