import { expect, it } from "@effect/vitest"
import type { PaymentIntent } from "@zepay/domain"
import { paymentStatusOf } from "../src/domain/status.ts"
import { mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()

const paymentOf = (description: string): PaymentIntent => {
  const payment = seed.payments.find((candidate) => candidate.description === description)
  if (payment === undefined) {
    throw new Error(`the mock seed must contain ${description}`)
  }
  return payment
}

it("reads a failed payment whose last attempt was declined as a decline", () => {
  expect(paymentStatusOf(paymentOf("Order 1044"))).toEqual({
    label: "Declined",
    hint: "Insufficient funds",
    tone: "danger"
  })
})

it("reads a failed payment after provider failures as a provider failure", () => {
  expect(paymentStatusOf(paymentOf("Order 1049"))).toEqual({
    label: "Failed",
    hint: "Providers unavailable",
    tone: "danger"
  })
})

it("keeps the state name for a payment that has not failed", () => {
  expect(paymentStatusOf(paymentOf("Order 1042"))).toEqual({
    label: "succeeded",
    hint: undefined,
    tone: "ok"
  })
})
