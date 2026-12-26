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

  it("connects Adyen in the sandbox, then moves it to live with its prefix", async () => {
    const { user } = await openAt("/providers/new?kind=adyen")
    const form = await screen.findByRole("dialog", { name: "Connect Adyen" })
    const sandbox = within(form).getByRole("switch", { name: "These are sandbox keys" })
    if (sandbox.getAttribute("aria-checked") === "false") {
      await user.click(sandbox)
    }
    expect(within(form).queryByLabelText("Live URL prefix")).toBeNull()
    await user.type(within(form).getByLabelText("API key"), "good")
    await user.type(within(form).getByLabelText("Merchant account"), "ZepayTest")
    await user.type(within(form).getByLabelText("HMAC key"), "good")
    await user.click(within(form).getByRole("button", { name: "Check and connect" }))
    const adyen = await screen.findByRole("article", { name: "Adyen" })
    expect(within(adyen).getByText("Sandbox")).toBeTruthy()

    await user.click(within(adyen).getByRole("button", { name: "Replace the keys" }))
    const replace = await screen.findByRole("dialog", { name: "Replace the keys" })
    await user.click(within(replace).getByRole("switch", { name: "These are sandbox keys" }))
    await user.type(within(replace).getByLabelText("API key"), "live")
    await user.type(within(replace).getByLabelText("HMAC key"), "live")
    await user.click(within(replace).getByRole("button", { name: "Check and save" }))
    expect(within(replace).getByText("Paste the Live URL prefix.")).toBeTruthy()
    await user.type(within(replace).getByLabelText("Live URL prefix"), "1797a841fbb37ca7-AdyenDemo")
    await user.click(within(replace).getByRole("button", { name: "Check and save" }))
    expect(await within(await screen.findByRole("article", { name: "Adyen" })).findByText("Live")).toBeTruthy()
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
