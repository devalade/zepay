import { screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { openAt } from "./open.tsx"

describe("payments", () => {
  it("sends back part of a payment and writes it in its story", async () => {
    const { user } = await openAt("/payments")
    await user.click(await screen.findByRole("link", { name: /Adaeze Okafor/ }))
    await user.click(await screen.findByRole("button", { name: "Refund" }))
    const amount = await screen.findByLabelText("Amount")

    await user.clear(amount)
    await user.type(amount, "99999999")
    expect(await screen.findByText(/Enter an amount up to NGN 17,375.00/)).toBeTruthy()

    await user.clear(amount)
    await user.type(amount, "4500.50")
    await user.click(await screen.findByRole("button", { name: "Refund NGN 4,500.50" }))
    expect(await screen.findByText("NGN 4,500.50 refunded")).toBeTruthy()
  })

  it("takes a held payment, which then needs nobody", async () => {
    const { user } = await openAt("/payments?group=needs_you")
    await user.click(await screen.findByRole("link", { name: /Fatou Ndiaye/ }))
    await user.click(await screen.findByRole("button", { name: "Take the payment" }))

    const record = await screen.findByRole("article", { name: "Payment from Fatou Ndiaye" })
    expect(await within(record).findByText("Paid")).toBeTruthy()
    expect(await screen.findByText("3 payments need you.")).toBeTruthy()
  })

  it("cancels a held payment only once confirmed", async () => {
    const { user } = await openAt("/payments?group=needs_you")
    await user.click(await screen.findByRole("link", { name: /Fatou Ndiaye/ }))
    await user.click(await screen.findByRole("button", { name: "Cancel payment" }))
    await user.click(await screen.findByRole("button", { name: "Cancel it" }))

    const record = await screen.findByRole("article", { name: "Payment from Fatou Ndiaye" })
    expect((await within(record).findAllByText("Canceled")).length).toBeGreaterThan(0)
    expect(within(record).queryByRole("button", { name: "Refund" })).toBeNull()
  })

  it("blocks a disputed shopper in one step, offers no refund, and can take it back", async () => {
    const { user } = await openAt("/payments")
    await user.click(await screen.findByRole("link", { name: /Dale Whitfield/ }))
    const record = await screen.findByRole("article", { name: "Payment from Dale Whitfield" })
    expect(within(record).queryByRole("button", { name: "Refund" })).toBeNull()

    await user.click(within(record).getByRole("button", { name: "Mark as fraud" }))
    const dialog = await screen.findByRole("dialog", { name: "Mark this payment as fraud?" })
    expect(within(dialog).getByRole("checkbox", { name: "Block their card and email too" })).toBeTruthy()
    await user.click(within(dialog).getByRole("button", { name: "Mark as fraud" }))

    await user.click(await within(record).findByRole("button", { name: "Not fraud" }))
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Not fraud" }))
    expect(await within(record).findByRole("button", { name: "Mark as fraud" })).toBeTruthy()
  })

  it("keeps its filters in the address and offers a way out when nothing matches", async () => {
    const { router, user } = await openAt("/payments?method=mtn&q=nobody")
    await user.click(await screen.findByRole("button", { name: "Show them all" }))

    expect(await screen.findByRole("link", { name: /Adaeze Okafor/ })).toBeTruthy()
    expect(router.state.location.search).not.toHaveProperty("method")
  })

  it("counts only what the search found, in the title and in every tab", async () => {
    const { user } = await openAt("/payments")
    await screen.findByRole("tab", { name: /^Declined/ })
    await user.type(screen.getByRole("searchbox", { name: "Find a payment" }), "adaeze")

    expect(await screen.findByRole("heading", { name: /^1 payment found\./ })).toBeTruthy()
    expect(screen.queryByRole("tab", { name: /^Declined/ })).toBeNull()
  })

  it("sends an old refunds address to the refunded payments", async () => {
    const { router } = await openAt("/refunds")
    await screen.findByRole("link", { name: /Adaeze Okafor/ })

    expect(router.state.location.pathname).toBe("/payments")
    expect(router.state.location.search).toMatchObject({ group: "refunded" })
  })
})
