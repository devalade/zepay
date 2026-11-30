import { expect, it } from "@effect/vitest"
import { compareSides } from "../src/reconciliation/compare.ts"

it("reports a matched record with no difference", () => {
  expect(
    compareSides(
      { status: "succeeded", amountMinor: 5000n, currency: "XOF", feeMinor: 100n },
      { status: "succeeded", amountMinor: 5000n, currency: "XOF", feeMinor: 100n }
    )
  ).toEqual([])
})

it("reports a status that differs", () => {
  expect(compareSides({ status: "succeeded" }, { status: "failed" })).toEqual(["status_differs"])
})

it("reports an amount that differs", () => {
  expect(
    compareSides({ amountMinor: 5000n, currency: "XOF" }, { amountMinor: 4000n, currency: "XOF" })
  ).toEqual(["amount_differs"])
})

it("reports a currency that differs as an amount difference", () => {
  expect(
    compareSides({ amountMinor: 5000n, currency: "XOF" }, { amountMinor: 5000n, currency: "XAF" })
  ).toEqual(["amount_differs"])
})

it("reports a fee the provider charges and Zepay did not record", () => {
  expect(compareSides({ status: "succeeded" }, { status: "succeeded", feeMinor: 25n })).toEqual([
    "fee_differs"
  ])
})

it("reports a fee that differs", () => {
  expect(compareSides({ feeMinor: 100n }, { feeMinor: 125n })).toEqual(["fee_differs"])
})

it("keeps quiet about a fee only Zepay estimated", () => {
  expect(compareSides({ feeMinor: 100n }, { status: "succeeded" })).toEqual([])
})

it("reports a record the provider does not have", () => {
  expect(compareSides({ status: "succeeded", amountMinor: 5000n }, {})).toEqual([
    "missing_at_provider"
  ])
})

it("reports a record Zepay does not have", () => {
  expect(compareSides({}, { status: "succeeded", amountMinor: 5000n })).toEqual([
    "missing_in_zepay"
  ])
})

it("reports every difference of one record together", () => {
  expect(
    compareSides(
      { status: "succeeded", amountMinor: 5000n, currency: "XOF" },
      { status: "failed", amountMinor: 4000n, currency: "XOF", feeMinor: 10n }
    )
  ).toEqual(["status_differs", "amount_differs", "fee_differs"])
})
