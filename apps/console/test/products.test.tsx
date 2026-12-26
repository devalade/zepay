import { screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { openAt } from "./open.tsx"

describe("products", () => {
  it("creates a product with its price and gives its link", async () => {
    const { user } = await openAt("/products/new")
    await user.type(await screen.findByLabelText("Name"), "Beaded waist chain")
    await user.type(screen.getByLabelText("Price"), "7500")
    await user.click(screen.getByRole("tab", { name: "Monthly" }))
    await user.click(screen.getByRole("button", { name: "Create product" }))

    expect(await screen.findByText("Beaded waist chain is on sale")).toBeTruthy()
    await user.click(screen.getByRole("button", { name: "Done" }))
    const row = await screen.findByRole("link", { name: /Beaded waist chain/ })
    expect(within(row).getByText("every month")).toBeTruthy()
  })

  it("creates nothing without a name and a price, and says what is missing", async () => {
    const { user } = await openAt("/products/new")
    await user.click(await screen.findByRole("button", { name: "Create product" }))

    expect(screen.getByText("Give the product a name.")).toBeTruthy()
    expect(screen.getByText("Enter a price above zero.")).toBeTruthy()
  })

  it("asks before closing a form with work in it", async () => {
    const { router, user } = await openAt("/products/new")
    await user.type(await screen.findByLabelText("Name"), "Beaded")
    await user.keyboard("{Escape}")
    await user.click(await screen.findByRole("button", { name: "Keep editing" }))
    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("Beaded")

    await user.keyboard("{Escape}")
    await user.click(await screen.findByRole("button", { name: "Leave" }))
    await screen.findByRole("link", { name: "New product" })
    expect(router.state.location.pathname).toBe("/products")
  })

  it("stops selling a product, and sells it again", async () => {
    const { user } = await openAt("/products")
    await user.click(await screen.findByRole("link", { name: /Hand-woven raffia basket/ }))
    await user.click(await screen.findByRole("button", { name: "Stop selling it" }))
    await user.click(await screen.findByRole("button", { name: "Stop selling" }))
    await user.click(await screen.findByRole("button", { name: "Sell it again" }))

    expect(await screen.findByText("5 products on sale.")).toBeTruthy()
  })
})
