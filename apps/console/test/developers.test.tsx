import { screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { openAt } from "./open.tsx"

describe("keys", () => {
  it("shows a new key once, in full", async () => {
    const { user } = await openAt("/developers")
    await user.click(await screen.findByRole("button", { name: "New test key" }))
    await user.click(await screen.findByRole("button", { name: "Create key" }))
    const sheet = await screen.findByRole("dialog", { name: "Copy your key now" })
    const key = within(sheet).getByText(/^sk_test_[\da-f]{64}$/).textContent
    await user.click(within(sheet).getByRole("button", { name: "Done" }))

    expect(await screen.findByText(/^5 keys in use/)).toBeTruthy()
    expect(screen.queryByText(key)).toBeNull()
  })

  it("asks before a key is stopped", async () => {
    const { user } = await openAt("/developers")
    await user.click(await screen.findByRole("button", { name: "Stop sk_live_4c71" }))
    expect(await screen.findByText(/stops taking real payments/)).toBeTruthy()
    await user.click(screen.getByRole("button", { name: "Stop the key" }))
    expect(await screen.findByText(/^3 keys in use/)).toBeTruthy()
  })
})

describe("webhooks", () => {
  it("adds an endpoint, shows its secret and sends it a test", async () => {
    const { user } = await openAt("/developers/webhooks/new")
    const form = await screen.findByRole("dialog", { name: "Add an endpoint" })
    await user.type(within(form).getByLabelText("Address"), "shop.example")
    await user.click(within(form).getByRole("button", { name: "Add endpoint" }))
    expect(within(form).getByText(/^Enter a full address/)).toBeTruthy()

    await user.clear(within(form).getByLabelText("Address"))
    await user.type(within(form).getByLabelText("Address"), "https://shop.example/zepay")
    await user.click(within(form).getByRole("checkbox", { name: "Payouts" }))
    await user.click(within(form).getByRole("button", { name: "Add endpoint" }))

    const detail = await screen.findByRole("article", { name: "shop.example/zepay" })
    expect(within(detail).getByText("11 events")).toBeTruthy()
    await user.click(within(detail).getByRole("button", { name: "Show the secret" }))
    expect(await within(detail).findByText(/^whsec_mock_/)).toBeTruthy()
    await user.click(within(detail).getByRole("button", { name: "Send a test" }))
    expect(await within(detail).findByText("Test message")).toBeTruthy()
  })
})

describe("errors", () => {
  it("opens an error's own address on that error", async () => {
    const { router } = await openAt("/docs/errors#payment_blocked")
    expect(await screen.findByText("payment_blocked")).toBeTruthy()
    expect(router.state.location.pathname).toBe("/developers/errors")
    expect(router.state.location.hash).toBe("payment_blocked")
  })
})
