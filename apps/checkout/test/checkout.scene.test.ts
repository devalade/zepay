// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { ApiError } from "@zepay/sdk"
import { Effect, Option } from "effect"
import { CheckoutMessage } from "../src/Messages.ts"
import { CheckoutNoDeps, ConfirmPayment, LoadPayment, RefreshPayment, TokenizeCard } from "../src/Checkout.ts"
import { fixturePayments, tokenizedCard } from "./fixture.ts"

const props = (paymentId: string, returned = false) => ({
  paymentId,
  returned,
  today: { year: 2026, month: 11 }
})

const amount = Locator.text("₦1,050.00")
const cardLabel = (name: string) => HtmlLocator.label(name)
const payButton = HtmlLocator.role("button", { name: "Pay ₦1,050.00" })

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
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixturePayments.card.id))
    s.expectExact(LoadPayment)
      .resolve(LoadPayment, CheckoutMessage.SucceededLoadPayment({ payment: fixturePayments.card }))
      .expect(amount).toExist()
      .expect(Locator.text("A-1042, two bags of coffee")).toExist()
      .expect(cardLabel("Card number")).toExist()
      .expect(HtmlLocator.role("button", { name: "Mobile money" })).toExist()
      .click(HtmlLocator.role("button", { name: "Mobile money" }))
      .expect(cardLabel("Mobile number")).toExist()
      .expect(Locator.text("MTN Mobile Money")).toExist()
  }))

it.effect("rejects a mistyped card number without asking the vault", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixturePayments.card.id))
    s.expectExact(LoadPayment)
      .resolve(LoadPayment, CheckoutMessage.SucceededLoadPayment({ payment: fixturePayments.card }))
    fillCard(s, "4242 4242 4242 4241")
      .click(payButton)
      .expect(Locator.text("This card number is not valid")).toExist()
    assert.strictEqual(s.pending.length, 0)
  }))

it.effect("rejects an expired card", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixturePayments.card.id))
    s.expectExact(LoadPayment)
      .resolve(LoadPayment, CheckoutMessage.SucceededLoadPayment({ payment: fixturePayments.card }))
      .type(cardLabel("Card number"), "4242424242424242")
      .type(cardLabel("Expiry (MM/YY)"), "01/24")
      .type(cardLabel("Security code"), "123")
      .click(payButton)
      .expect(Locator.text("This card has expired")).toExist()
  }))

it.effect("asks for a usable mobile number before confirming", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixturePayments.card.id))
    s.expectExact(LoadPayment)
      .resolve(LoadPayment, CheckoutMessage.SucceededLoadPayment({ payment: fixturePayments.card }))
      .click(HtmlLocator.role("button", { name: "Mobile money" }))
      .type(cardLabel("Mobile number"), "0123")
      .click(payButton)
      .expect(Locator.text("Enter a mobile number with 9 to 15 digits")).toExist()
  }))

it.effect("tokenizes the card before it confirms the payment", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixturePayments.card.id))
    s.expectExact(LoadPayment)
      .resolve(LoadPayment, CheckoutMessage.SucceededLoadPayment({ payment: fixturePayments.card }))
    fillCard(s)
      .type(cardLabel("Name on card"), "Ada Lovelace")
      .click(payButton)
      .expectExact(TokenizeCard)
      .resolve(TokenizeCard, CheckoutMessage.SucceededTokenizeCard({ token: tokenizedCard }))
      .expectExact(ConfirmPayment)
      .resolve(ConfirmPayment, CheckoutMessage.SucceededConfirmPayment({ payment: fixturePayments.paid }))
      .expect(Locator.text("Payment complete")).toExist()
  }))

it.effect("renders a decline from its decline code", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixturePayments.card.id))
    s.expectExact(LoadPayment)
      .resolve(LoadPayment, CheckoutMessage.SucceededLoadPayment({ payment: fixturePayments.card }))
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

it.effect("renders the one time code step and polls after a full code is entered", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixturePayments.otp.id, true))
    s.expectExact(LoadPayment)
      .resolve(LoadPayment, CheckoutMessage.SucceededLoadPayment({ payment: fixturePayments.otp }))
      .expect(Locator.text("Enter the code from your bank")).toExist()
      .expect(Locator.text("Your bank sent a 6 digit code to the phone ending 0101.")).toExist()
      .type(cardLabel("Verification code"), "123")
      .click(HtmlLocator.role("button", { name: "Verify code" }))
      .expect(Locator.text("Enter the 6 digit code your bank sent")).toExist()
      .type(cardLabel("Verification code"), "123456")
      .click(HtmlLocator.role("button", { name: "Verify code" }))
      .expectExact(RefreshPayment)
      .resolve(RefreshPayment, CheckoutMessage.SucceededRefreshPayment({ payment: fixturePayments.paid }))
      .expect(Locator.text("Payment complete")).toExist()
  }))

it.effect("shows the bank redirect link and checks the status by itself on return", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixturePayments.redirect.id, true))
    s.expectExact(LoadPayment)
      .resolve(LoadPayment, CheckoutMessage.SucceededLoadPayment({ payment: fixturePayments.redirect }))
      .expect(Locator.text("Your bank needs to verify this payment")).toExist()
      .expect(HtmlLocator.role("link", { name: "Continue to your bank" })).toHaveAttribute(
        "href",
        "https://bank.example.com/verify/3ds?state=fixture"
      )
      .expect(Locator.text("Checking again in 2 seconds. 30 seconds left in this check.")).toExist()
      .click(HtmlLocator.role("button", { name: "Check payment status" }))
      .expectExact(RefreshPayment)
      .resolve(RefreshPayment, CheckoutMessage.SucceededRefreshPayment({ payment: fixturePayments.paid }))
      .expect(Locator.text("Payment complete")).toExist()
  }))

it.effect("waits for a mobile money confirmation with a countdown", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixturePayments.mobile.id, true))
    s.expectExact(LoadPayment)
      .resolve(LoadPayment, CheckoutMessage.SucceededLoadPayment({ payment: fixturePayments.mobile }))
      .expect(Locator.text("Confirm the payment on your phone")).toExist()
      .expect(Locator.text("Approve the payment in the MTN Mobile Money prompt on 024 555 0101.")).toExist()
      .expect(Locator.text("Checking again in 2 seconds. 30 seconds left in this check.")).toExist()
      .click(HtmlLocator.role("button", { name: "Check payment status" }))
      .expectExact(RefreshPayment)
      .resolve(RefreshPayment, CheckoutMessage.SucceededRefreshPayment({ payment: fixturePayments.paid }))
      .expect(Locator.text("Payment complete")).toExist()
  }))

it.effect("confirms a payment that already carries its method", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixturePayments.preset.id))
    s.expectExact(LoadPayment)
      .resolve(LoadPayment, CheckoutMessage.SucceededLoadPayment({ payment: fixturePayments.preset }))
      .expect(Locator.text("MTN Mobile Money · 024 555 0101")).toExist()
      .click(payButton)
      .expectExact(ConfirmPayment)
      .resolve(ConfirmPayment, CheckoutMessage.SucceededConfirmPayment({ payment: fixturePayments.paid }))
      .expect(Locator.text("Payment complete")).toExist()
  }))

it.effect("reports an unreadable payment link without calling the API", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props("not-a-payment-id"))
    s.expect(Locator.text("This payment link is not valid")).toExist()
    assert.strictEqual(s.pending.length, 0)
  }))
