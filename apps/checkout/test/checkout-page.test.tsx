import { CheckoutSessionId, ConnectorDeclined } from "@zepay/domain"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Result, Schema } from "effect"
import { afterEach, expect, it } from "vitest"
import type { Gateway } from "#data/gateway.ts"
import { CheckoutPage } from "#pages/CheckoutPage.tsx"
import { SubscriberPage } from "#pages/SubscriberPage.tsx"
import { block, fixtureGateway, fixturePayments, fixtureSessionId, summaryWith, viewOf } from "./fixture.ts"
import { fillCard, payButton, today } from "./open.tsx"

afterEach(cleanup)

const session = Schema.decodeSync(CheckoutSessionId)(fixtureSessionId)

const openCheckout = (scenario: string, change: Partial<Gateway> = {}) => {
  render(<CheckoutPage gateway={{ ...fixtureGateway(new URLSearchParams({ scenario })), go: () => undefined, ...change }} session={session} today={today} />)
  return userEvent.setup()
}

it("pays with the method the seller already set", async () => {
  const user = openCheckout("preset")
  expect(await screen.findByText(/You pay with MTN, 024 555 0101/u)).toBeTruthy()
  await user.click(screen.getByRole("button", { name: /^Subscribe/u }))
  expect(await screen.findByRole("heading", { name: /paid/u })).toBeTruthy()
})

it("shows a payment that is already paid", async () => {
  openCheckout("paid")
  expect(await screen.findByRole("heading", { name: /NGN 1,050\.00 paid/u })).toBeTruthy()
  expect(screen.queryByRole("button", { name: /^(?:Pay|Subscribe)/u })).toBeNull()
})

it("shows the bank's words when it sent a code", async () => {
  openCheckout("otp")
  expect(await screen.findByText("Your bank sent a 6 digit code to the phone ending 0101.")).toBeTruthy()
})

it("sends a shopper refused at the bank back to the product to try again", async () => {
  openCheckout(
    "card",
    {
      session: () =>
        Promise.resolve(
          Result.succeed(
            viewOf(
              {
                ...fixturePayments.redirect,
                state: "failed",
                metadata: { product_id: "prod_01J00000000000000000000001", checkout_id: "co_1" },
                attempts: fixturePayments.redirect.attempts.map((attempt) => ({ ...attempt, error: new ConnectorDeclined({ declineCode: "do_not_honor", rawCode: "05", rawMessage: "Do not honor" }) }))
              },
              summaryWith({ oneTime: true })
            )
          )
        )
    }
  )
  const again = await screen.findByRole("link", { name: "Try again" })
  expect(again.getAttribute("href")).toBe("/p/prod_01J00000000000000000000001?currency=NGN&checkout=co_1")
})

it("says a security check stopped the card, and that nothing was charged", async () => {
  let refused = false
  const user = openCheckout("card", {
    confirm: () => {
      refused = true
      return Promise.resolve(Result.fail(block))
    },
    session: () => Promise.resolve(Result.succeed(viewOf({ ...fixturePayments.card, state: refused ? "failed" : "requires_payment_method" }, summaryWith({ oneTime: true }))))
  })
  await fillCard(user)
  await user.click(payButton())
  expect(await screen.findByRole("heading", { name: "This payment could not be completed." })).toBeTruthy()
  expect(screen.getByText(/You were not charged\. Pay another way, or contact the seller\./u)).toBeTruthy()
})

it("says a link without a payment is not valid", () => {
  render(<CheckoutPage gateway={fixtureGateway()} session={undefined} today={today} />)
  expect(screen.getByRole("heading", { name: "This payment link is not valid." })).toBeTruthy()
})

it("cancels a subscription only after asking", async () => {
  render(<SubscriberPage gateway={fixtureGateway()} token="t" />)
  const user = userEvent.setup()
  expect(await screen.findByRole("heading", { name: /Pay before 8 December 2026 to keep it/u })).toBeTruthy()
  await user.click(screen.getByRole("button", { name: "Cancel subscription" }))
  await user.click(await screen.findByRole("button", { name: "Cancel it" }))
  expect(await screen.findByText("Canceled. It stays on until 1 December 2026.")).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Cancel subscription" })).toBeNull()
})
