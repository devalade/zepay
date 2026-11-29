// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { ApiError } from "@zepay/sdk"
import { Effect, Option } from "effect"
import { CheckoutMessage } from "../src/Messages.ts"
import { CheckoutNoDeps, ConfirmPayment, LoadCheckout, RefreshPayment, TokenizeCard } from "../src/Checkout.ts"
import { fixturePayments, fixtureSessionId, fixtureSummary, summaryWith, tokenizedCard } from "./fixture.ts"

const props = (sessionId: string, returned = false) => ({
  sessionId,
  returned,
  today: { year: 2026, month: 11 }
})

const amount = Locator.text("₦1,050.00")
const cardLabel = (name: string) => HtmlLocator.label(name)
const payButton = HtmlLocator.role("button", { name: "Subscribe · ₦1,050.00 / month" })

const declined = new ApiError({
  type: "ConnectorDeclined",
  code: "payment_declined",
  message: "The payment was declined by the connector (insufficient_funds).",
  retryable: false,
  declineCode: Option.some("insufficient_funds"),
  attemptId: Option.none(),
  traceId: "trc_01J8Z3K4M5N6P7Q8R9S0T1V2W",
  docUrl: "https://zepay.dev/docs/errors#payment_declined"
})

type Cursor = HtmlScene.Steps<typeof CheckoutNoDeps, never>

const fillCard = (s: Cursor, number = "4242424242424242") =>
  s.type(cardLabel("Card number"), number)
    .type(cardLabel("Expiry (MM/YY)"), "12/29")
    .type(cardLabel("Security code"), "123")

it.effect("renders the amount, the reference and both methods for a card payment", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId))
    s.expectExact(LoadCheckout)
      .resolve(LoadCheckout, CheckoutMessage.SucceededLoadCheckout({ payment: fixturePayments.card, summary: fixtureSummary }))
      .expect(amount).toExist()
      .expect(Locator.text("Ledger for small shops")).toExist()
      .expect(cardLabel("Card number")).toExist()
      .expect(HtmlLocator.role("button", { name: "Mobile money" })).toExist()
      .click(HtmlLocator.role("button", { name: "Mobile money" }))
      .expect(cardLabel("Mobile number")).toExist()
      .expect(Locator.text("MTN")).toExist()
  }))

it.effect("shows every uploaded picture with thumbnails to switch", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId))
    s.expectExact(LoadCheckout)
      .resolve(
        LoadCheckout,
        CheckoutMessage.SucceededLoadCheckout({
          payment: fixturePayments.card,
          summary: summaryWith({ pictures: 3 })
        })
      )
      .expect(HtmlLocator.role("img", { name: "Ledger for small shops" })).toExist()
      .expect(HtmlLocator.role("button", { name: "Show picture 1 of 3" })).toExist()
      .expect(HtmlLocator.role("button", { name: "Show picture 3 of 3" })).toExist()
      .click(HtmlLocator.role("button", { name: "Show picture 2 of 3" }))
      .expect(HtmlLocator.role("button", { name: "Show picture 2 of 3" })).toHaveAttribute("aria-pressed", "true")
      .expect(HtmlLocator.role("button", { name: "Show picture 1 of 3" })).toHaveAttribute("aria-pressed", "false")
  }))

it.effect("draws no thumbnail row for a single picture and no frame at all without one", () =>
  Effect.gen(function* () {
    const single = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId))
    single.expectExact(LoadCheckout)
      .resolve(
        LoadCheckout,
        CheckoutMessage.SucceededLoadCheckout({
          payment: fixturePayments.card,
          summary: summaryWith({ pictures: 1 })
        })
      )
      .expect(HtmlLocator.role("img", { name: "Ledger for small shops" })).toExist()
      .expect(HtmlLocator.role("button", { name: "Show picture 1 of 1" })).toBeAbsent()

    const none = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId))
    none.expectExact(LoadCheckout)
      .resolve(
        LoadCheckout,
        CheckoutMessage.SucceededLoadCheckout({
          payment: fixturePayments.card,
          summary: summaryWith({ pictures: 0 })
        })
      )
      .expect(HtmlLocator.role("img", { name: "Ledger for small shops" })).toBeAbsent()
      .expect(Locator.text("Ledger for small shops")).toExist()
  }))

it.effect("rejects a mistyped card number without asking the vault", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId))
    s.expectExact(LoadCheckout)
      .resolve(LoadCheckout, CheckoutMessage.SucceededLoadCheckout({ payment: fixturePayments.card, summary: fixtureSummary }))
    fillCard(s, "4242 4242 4242 4241")
      .click(payButton)
      .expect(Locator.text("This card number is not valid")).toExist()
    assert.strictEqual(s.pending.length, 0)
  }))

it.effect("rejects an expired card", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId))
    s.expectExact(LoadCheckout)
      .resolve(LoadCheckout, CheckoutMessage.SucceededLoadCheckout({ payment: fixturePayments.card, summary: fixtureSummary }))
      .type(cardLabel("Card number"), "4242424242424242")
      .type(cardLabel("Expiry (MM/YY)"), "01/24")
      .type(cardLabel("Security code"), "123")
      .click(payButton)
      .expect(Locator.text("This card has expired")).toExist()
  }))

it.effect("asks for a usable mobile number before confirming", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId))
    s.expectExact(LoadCheckout)
      .resolve(LoadCheckout, CheckoutMessage.SucceededLoadCheckout({ payment: fixturePayments.card, summary: fixtureSummary }))
      .click(HtmlLocator.role("button", { name: "Mobile money" }))
      .type(cardLabel("Mobile number"), "0123")
      .click(payButton)
      .expect(Locator.text("Enter a mobile number with 9 to 15 digits")).toExist()
  }))

it.effect("tokenizes the card before it confirms the payment", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId))
    s.expectExact(LoadCheckout)
      .resolve(LoadCheckout, CheckoutMessage.SucceededLoadCheckout({ payment: fixturePayments.card, summary: fixtureSummary }))
    fillCard(s)
      .type(cardLabel("Name on card"), "Ada Lovelace")
      .click(payButton)
      .expectExact(TokenizeCard)
      .resolve(TokenizeCard, CheckoutMessage.SucceededTokenizeCard({ token: tokenizedCard }))
      .expectExact(ConfirmPayment)
      .resolve(ConfirmPayment, CheckoutMessage.SucceededConfirmPayment({ payment: fixturePayments.paid }))
      .expect(Locator.text("Payment received")).toExist()
  }))

it.effect("renders a decline from its decline code", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId))
    s.expectExact(LoadCheckout)
      .resolve(LoadCheckout, CheckoutMessage.SucceededLoadCheckout({ payment: fixturePayments.card, summary: fixtureSummary }))
    fillCard(s)
      .click(payButton)
      .expectExact(TokenizeCard)
      .resolve(TokenizeCard, CheckoutMessage.SucceededTokenizeCard({ token: tokenizedCard }))
      .expectExact(ConfirmPayment)
      .resolve(ConfirmPayment, CheckoutMessage.FailedConfirmPayment({ failure: declined }))
      .expect(Locator.text("Not enough funds on this card")).toExist()
      .expect(HtmlLocator.role("alert")).toHaveText(
        "Your bank declined the payment because the card does not have enough funds."
      )
  }))

it.effect("waits for the bank's one time code instead of collecting it", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId, true))
    s.expectExact(LoadCheckout)
      .resolve(LoadCheckout, CheckoutMessage.SucceededLoadCheckout({ payment: fixturePayments.otp, summary: fixtureSummary }))
      .expect(Locator.text("Confirm the payment with your bank")).toExist()
      .expect(Locator.text("Your bank sent a 6 digit code to the phone ending 0101.")).toExist()
      .expect(
        Locator.text("Enter the code where your bank asked for it. This page only waits for the bank to answer.")
      ).toExist()
      .expect(cardLabel("Verification code")).toBeAbsent()
      .click(HtmlLocator.role("button", { name: "Check payment status" }))
      .expectExact(RefreshPayment)
      .resolve(RefreshPayment, CheckoutMessage.SucceededRefreshPayment({ payment: fixturePayments.paid }))
      .expect(Locator.text("Payment received")).toExist()
  }))

it.effect("shows the bank redirect link and checks the status by itself on return", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId, true))
    s.expectExact(LoadCheckout)
      .resolve(LoadCheckout, CheckoutMessage.SucceededLoadCheckout({ payment: fixturePayments.redirect, summary: fixtureSummary }))
      .expect(Locator.text("Your bank needs to verify this payment")).toExist()
      .expect(HtmlLocator.role("link", { name: "Continue to your bank" })).toHaveAttribute(
        "href",
        "https://bank.example.com/verify/3ds?state=fixture"
      )
      .expect(Locator.text("Checking again in 2 seconds. 30 seconds left in this check.")).toExist()
      .click(HtmlLocator.role("button", { name: "Check payment status" }))
      .expectExact(RefreshPayment)
      .resolve(RefreshPayment, CheckoutMessage.SucceededRefreshPayment({ payment: fixturePayments.paid }))
      .expect(Locator.text("Payment received")).toExist()
  }))

it.effect("waits for a mobile money confirmation with a countdown", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId, true))
    s.expectExact(LoadCheckout)
      .resolve(LoadCheckout, CheckoutMessage.SucceededLoadCheckout({ payment: fixturePayments.mobile, summary: fixtureSummary }))
      .expect(Locator.text("Confirm the payment on your phone")).toExist()
      .expect(Locator.text("Approve the payment in the MTN Mobile Money prompt on 024 555 0101.")).toExist()
      .expect(Locator.text("Checking again in 2 seconds. 30 seconds left in this check.")).toExist()
      .click(HtmlLocator.role("button", { name: "Check payment status" }))
      .expectExact(RefreshPayment)
      .resolve(RefreshPayment, CheckoutMessage.SucceededRefreshPayment({ payment: fixturePayments.paid }))
      .expect(Locator.text("Payment received")).toExist()
  }))

it.effect("confirms a payment that already carries its method", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId))
    s.expectExact(LoadCheckout)
      .resolve(LoadCheckout, CheckoutMessage.SucceededLoadCheckout({ payment: fixturePayments.preset, summary: fixtureSummary }))
      .expect(Locator.text("MTN Mobile Money · 024 555 0101")).toExist()
      .click(payButton)
      .expectExact(ConfirmPayment)
      .resolve(ConfirmPayment, CheckoutMessage.SucceededConfirmPayment({ payment: fixturePayments.paid }))
      .expect(Locator.text("Payment received")).toExist()
  }))

it.effect("shows the link's reference when the payment cannot be loaded", () =>
  Effect.gen(function* () {
    const missing = new ApiError({
      type: "CheckoutSessionNotFound",
      code: "checkout_session_not_found",
      message: "The checkout session was not found.",
      retryable: false,
      declineCode: Option.none(),
      attemptId: Option.none(),
      traceId: "trc_01J8Z3K4M5N6P7Q8R9S0T1V2W",
      docUrl: "https://zepay.dev/docs/errors#checkout_session_not_found"
    })
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId))
    s.expectExact(LoadCheckout)
      .resolve(LoadCheckout, CheckoutMessage.FailedLoadPayment({ failure: missing }))
      .expect(Locator.text("Reading the payment")).toBeAbsent()
      .expect(Locator.text("This payment could not be loaded")).toExist()
      .expect(Locator.text("Reference")).toExist()
      .expect(Locator.text("This payment link is not valid")).toExist()
  }))

it.effect("reports an unreadable payment link without calling the API", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props("not-a-session"))
    s.expect(Locator.text("This payment link is not valid")).toExist()
    assert.strictEqual(s.pending.length, 0)
  }))
