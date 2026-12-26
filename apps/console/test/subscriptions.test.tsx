import { screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { openAt } from "./open.tsx"

describe("subscriptions", () => {
  it("shows the product, every payment and what happens next", async () => {
    const { user } = await openAt("/subscriptions")
    await user.click(await screen.findByRole("link", { name: /ada\.umeh/ }))

    const record = await screen.findByRole("article", { name: "Subscription of ada.umeh@example.com" })
    expect(within(record).getByRole("link", { name: "Ledger for small shops" })).toBeTruthy()
    expect(within(record).getAllByRole("link", { name: /^Paid/ })).toHaveLength(3)
    expect(within(record).getByText(/The next payment is taken from their card/)).toBeTruthy()
  })

  it("cancels at the end of what was paid", async () => {
    const { user } = await openAt("/subscriptions")
    await user.click(await screen.findByRole("link", { name: /yusuf\.garba/ }))
    await user.click(await screen.findByRole("button", { name: "Cancel subscription" }))
    await user.click(await screen.findByRole("button", { name: "Cancel it" }))

    const record = await screen.findByRole("article", { name: "Subscription of yusuf.garba@example.com" })
    expect(await within(record).findByText("Ending")).toBeTruthy()
    expect(within(record).queryByRole("button", { name: "Cancel subscription" })).toBeNull()
  })
})
