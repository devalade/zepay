// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { RequestFailed } from "@zepay/sdk"
import { Effect } from "effect"
import {
  ApproveReview,
  PaymentPageMessage,
  PaymentPageNoDeps,
  RejectReview
} from "../src/pages/payments/PaymentPage.ts"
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
    // Why this connector: the stored decision and its ranked candidates.
    s.expect(Locator.text("best recent approvals for card · NGN · NG")).toExist()
    s.expect(Locator.text("Strategy: Success-rate learning")).toExist()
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

const held = seed.payments.find(
  (candidate) => candidate.state === "requires_capture" && candidate.fraud?.decision === "review"
)

if (held === undefined) {
  throw new Error("the mock seed must contain a payment held for review")
}

it.effect("runs one review action at a time and frees both after a failure", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, { id: held.id })
    s.loaded("payment", held)
      .loaded("events", seed.eventPage)
      .loaded("connectors", seed.accountPage)
    const approve = HtmlLocator.role("button", { name: "Approve and capture" })
    const reject = HtmlLocator.role("button", { name: "Reject and cancel" })
    const failed = PaymentPageMessage.FailedReviewAction({
      failure: new RequestFailed({ reason: "transport", message: "The request timed out." })
    })

    s.click(approve)
    s.expect(approve).toBeDisabled()
    s.expect(reject).toBeDisabled()
    s.expectExact(ApproveReview).resolve(ApproveReview, failed)

    s.click(reject)
    s.expect(approve).toBeDisabled()
    s.expect(reject).toBeDisabled()
    s.expectExact(RejectReview).resolve(RejectReview, failed)
    s.click(approve).expectExact(ApproveReview).resolve(ApproveReview, failed)
  }))
