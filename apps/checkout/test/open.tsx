import { ProductId } from "@zepay/domain"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Schema } from "effect"
import { afterEach } from "vitest"
import type { Gateway } from "#data/gateway.ts"
import { PaymentPage } from "#pages/PaymentPage.tsx"
import type { PaymentPageProps } from "#pages/PaymentPage.tsx"
import { fixtureGateway } from "./fixture.ts"

afterEach(cleanup)

export const today = { year: 2026, month: 11 }

const product = Schema.decodeSync(ProductId)("prod_01J00000000000000000000001")

export const openPage = (gateway: Partial<Gateway> = {}, props: Partial<PaymentPageProps> = {}) => {
  render(<PaymentPage gateway={{ ...fixtureGateway(), go: () => undefined, ...gateway }} product={product} today={today} {...props} />)
  return userEvent.setup()
}

export type User = ReturnType<typeof userEvent.setup>

export const fillCard = async (user: User) => {
  await user.type(await screen.findByLabelText("Card number"), "4242424242424242")
  await user.type(screen.getByLabelText("Expires"), "1229")
  await user.type(screen.getByLabelText("Security code"), "123")
}

export const payButton = () => screen.getByRole("button", { name: /^(?:Pay|Subscribe)/u })
