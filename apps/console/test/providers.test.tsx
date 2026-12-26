import { screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { openAt } from "./open.tsx"

describe("providers", () => {
  it("connects one: address first, then keys that are checked", async () => {
    const { user } = await openAt("/providers")
    await user.click(await screen.findByRole("link", { name: "Add provider" }))
    await user.click(await screen.findByRole("link", { name: /^Checkout\.com/ }))
    const form = await screen.findByRole("dialog", { name: "Connect Checkout.com" })
    expect(within(form).getByText(/\/webhooks\/checkout\/ca_/)).toBeTruthy()

    await user.click(within(form).getByRole("button", { name: "Check and connect" }))
    expect(within(form).getByText("Paste the Secret key.")).toBeTruthy()

    expect(within(form).getByText("Paste the Client ID.")).toBeTruthy()

    await user.type(within(form).getByLabelText("Client ID"), "acme")
    expect(within(form).getByText("It starts with cli_.")).toBeTruthy()
    await user.clear(within(form).getByLabelText("Client ID"))
    await user.type(within(form).getByLabelText("Client ID"), "cli_vkuhvk4vjn2edkps7dfsq6emqm")

    await user.type(within(form).getByLabelText("Webhook secret"), "good")
    await user.type(within(form).getByLabelText("Secret key"), "wrong")
    await user.click(within(form).getByRole("button", { name: "Check and connect" }))
    expect(await within(form).findByRole("alert")).toBeTruthy()

    await user.clear(within(form).getByLabelText("Secret key"))
    await user.type(within(form).getByLabelText("Secret key"), "good")
    await user.click(within(form).getByRole("button", { name: "Check and connect" }))
    expect(await screen.findByRole("article", { name: "Checkout.com" })).toBeTruthy()
  })

  it("asks for sandbox keys in test, and shows no provider without a sandbox", async () => {
    const { user } = await openAt("/providers/new")
    expect(await screen.findByRole("link", { name: /^Stripe/ })).toBeTruthy()
    expect(screen.queryByRole("link", { name: /^PayPlus/ })).toBeNull()
    await user.click(await screen.findByRole("link", { name: /^Adyen/ }))
    const form = await screen.findByRole("dialog", { name: "Connect Adyen" })
    expect(within(form).queryByLabelText("Live URL prefix")).toBeNull()
  })

  it("asks before one is turned off", async () => {
    const { user } = await openAt("/providers")
    await user.click(await screen.findByRole("link", { name: /^Stripe/ }))
    await user.click(await screen.findByRole("switch", { name: "Takes payments" }))
    await user.click(await screen.findByRole("button", { name: "Turn it off" }))

    expect(await screen.findByText("Stripe is off")).toBeTruthy()
    expect((await screen.findByRole("switch", { name: "Takes payments" })).getAttribute("aria-checked")).toBe("false")
  })
})

describe("routing", () => {
  it("shows who gets a payment and keeps the goal that was picked", async () => {
    const { user } = await openAt("/providers/routing?currency=NGN&paidWith=card")
    expect(await screen.findAllByRole("link", { name: /^1.*Approved \d+%.*%$/ })).toHaveLength(1)

    await user.click(screen.getByRole("radio", { name: /^Lowest cost/ }))
    expect(await screen.findByText(/^Saved/)).toBeTruthy()
    expect(screen.getByRole("radio", { name: /^Lowest cost/ })).toHaveProperty("checked", true)
  })
})

describe("removing a provider", () => {
  it("is offered for one that was never used, and takes it off the list", async () => {
    const { user } = await openAt("/providers")
    await user.click(await screen.findByRole("link", { name: /^FeexPay/ }))
    await user.click(await screen.findByRole("button", { name: "Remove FeexPay" }))
    await user.click(await screen.findByRole("button", { name: "Remove it" }))
    expect(await screen.findByText("FeexPay is removed")).toBeTruthy()
    expect(screen.queryByRole("link", { name: /^FeexPay/ })).toBeNull()
  })
})
