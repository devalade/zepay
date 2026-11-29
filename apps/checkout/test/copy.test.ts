// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { ApiError } from "@zepay/sdk"
import { Effect, Option } from "effect"
import { CheckoutMessage } from "../src/Messages.ts"
import { CheckoutNoDeps, ConfirmPayment, LoadCheckout, TokenizeCard } from "../src/Checkout.ts"
import { fixturePayments, fixtureSessionId, fixtureSummary, tokenizedCard } from "./fixture.ts"

const banned = [
  ["URL", /\burls?\b/iu],
  ["cursor", /\bcursors?\b/iu],
  ["schema", /\bschemas?\b/iu],
  ["SDK", /\bsdks?\b/iu],
  ["typed", /\btyped\b/iu],
  ["minor units", /\bminor units?\b/iu],
  ["session storage", /\bsession ?storage\b/iu],
  ["decode", /\bdecod(?:e|ed|es|ing)\b/iu]
] as const

const copyOf = (root: Locator.Node): string => {
  const parts = [Locator.textOf(root)]
  for (const element of Locator.elements(root)) {
    for (const name of ["aria-label", "placeholder", "title", "data-tip", "alt"]) {
      const value = element.attrs?.[name]
      if (value !== undefined && value !== "") {
        parts.push(value)
      }
    }
  }
  return parts.join("\n")
}

const expectClean = (page: string, root: Locator.Node): void => {
  const copy = copyOf(root)
  for (const [word, pattern] of banned) {
    const match = pattern.exec(copy)
    const snippet =
      match === null ? "" : copy.slice(Math.max(0, match.index - 60), match.index + 60).replaceAll("\n", " ")
    assert.isNull(match, `${page} shows “${word}” in rendered copy: …${snippet}…`)
  }
}

const props = (sessionId: string, returned = false) => ({
  sessionId,
  returned,
  today: { year: 2026, month: 11 }
})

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

const loadedCard = (s: HtmlScene.Steps<typeof CheckoutNoDeps, never>) =>
  s.expectExact(LoadCheckout).resolve(LoadCheckout, CheckoutMessage.SucceededLoadCheckout({ payment: fixturePayments.card, summary: fixtureSummary }))

it.effect("checkout copy talks to the shopper", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId))
    loadedCard(s)
    expectClean("checkout card form", s.root)
    s.click(HtmlLocator.role("button", { name: "Mobile money" }))
    expectClean("checkout mobile money form", s.root)
  }))

it.effect("checkout waiting copy talks to the shopper", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId, true))
    s.expectExact(LoadCheckout)
      .resolve(LoadCheckout, CheckoutMessage.SucceededLoadCheckout({ payment: fixturePayments.otp, summary: fixtureSummary }))
    expectClean("checkout waiting for the bank", s.root)
  }))

it.effect("checkout paid copy talks to the shopper", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId))
    s.expectExact(LoadCheckout)
      .resolve(LoadCheckout, CheckoutMessage.SucceededLoadCheckout({ payment: fixturePayments.paid, summary: fixtureSummary }))
    expectClean("checkout paid", s.root)
  }))

it.effect("checkout decline copy talks to the shopper", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props(fixtureSessionId))
    loadedCard(s)
    s.type(HtmlLocator.label("Card number"), "4242424242424242")
      .type(HtmlLocator.label("Expiry (MM/YY)"), "12/29")
      .type(HtmlLocator.label("Security code"), "123")
      .click(HtmlLocator.role("button", { name: "Subscribe · ₦1,050.00 / month" }))
      .expectExact(TokenizeCard)
      .resolve(TokenizeCard, CheckoutMessage.SucceededTokenizeCard({ token: tokenizedCard }))
      .expectExact(ConfirmPayment)
      .resolve(ConfirmPayment, CheckoutMessage.FailedConfirmPayment({ failure: declined }))
    expectClean("checkout decline", s.root)
  }))

it.effect("an unreadable payment link talks to the shopper", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(CheckoutNoDeps, props("not-a-session"))
    expectClean("checkout invalid link", s.root)
  }))
