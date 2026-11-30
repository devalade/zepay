// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { PaymentPageNoDeps } from "../src/pages/payments/PaymentPage.ts"
import { mockIds, mockSeed } from "../src/sdk/Mock.ts"

const seed = mockSeed()
const payment = seed.payments[0]
const eventCount = seed.eventPage.data.filter((event) => event.intentId === mockIds.payment).length
const eventLog = HtmlLocator.role("tab", { name: `Event log (${eventCount})` })

if (payment === undefined) {
  throw new Error("the mock seed must contain a payment")
}

it.effect("shows the stored routing decision and switches to the event log", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, { id: mockIds.payment })
    s.loaded("payment", payment)
      .loaded("events", seed.eventPage)
      .loaded("connectors", seed.accountPage)
    s.expect(Locator.text("24,500.00")).toExist()
    // The method chip names the network token the attempt used.
    s.expect(Locator.text("Payment method")).toExist()
    s.expect(Locator.text("Network token")).toExist()
    // Why this connector: the stored decision, its rule and its ranked candidates.
    s.expect(Locator.text("matched rule rule_ngn_cards for NGN cards")).toExist()
    s.expect(Locator.text("Strategy rule · rule_ngn_cards")).toExist()
    s.expect(Locator.text("0.920")).toExist()
    s.expect(Locator.text("best recent success rate for this payment")).toExist()

    // The attempt timeline carries the decision; the event log is the default tab.
    s.expect(Locator.text("Attempt timeline")).toExist()
    s.expect(eventLog).toHaveAttributes({ "aria-selected": "true" })
    s.expect(Locator.text("refund recorded")).toExist()
    s.expect(Locator.text("payment captured")).toExist()
    s.expect(Locator.text("payment created")).toExist()
    // Money movement is derived from the same events.
    s.click(HtmlLocator.role("tab", { name: "Money movement" }))
    s.expect(Locator.text("captured")).toExist()
    s.expect(Locator.text("authorized")).toExist()
  }))

const failedPayment = seed.payments.find((candidate) => candidate.id === mockIds.failedPayment)
const providerFailurePayment = seed.payments.find(
  (candidate) => candidate.id === mockIds.providerFailurePayment
)

if (failedPayment === undefined || providerFailurePayment === undefined) {
  throw new Error("the mock seed must contain both failed payments")
}

it.effect("names a decline on a failed payment instead of a generic failure", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, { id: mockIds.failedPayment })
    s.loaded("payment", failedPayment)
      .loaded("events", seed.eventPage)
      .loaded("connectors", seed.accountPage)
    s.expect(Locator.text("Declined")).toExist()
    s.expect(Locator.text("Insufficient funds")).toExist()
    s.expect(Locator.text("Failed", { exact: true })).toBeAbsent()
  }))

it.effect("names a provider outage on a payment that failed after provider failures", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, { id: mockIds.providerFailurePayment })
    s.loaded("payment", providerFailurePayment)
      .loaded("events", seed.eventPage)
      .loaded("connectors", seed.accountPage)
    s.expect(Locator.text("Failed", { exact: true })).toExist()
    s.expect(Locator.text("Providers unavailable")).toExist()
    s.expect(Locator.text("Declined", { exact: true })).toBeAbsent()
  }))
