// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { PublicQuote } from "@zepay/api-spec"
import { Checkbox, CheckboxEvents } from "@zepay/ui"
import { CheckoutSessionId, ProductId } from "@zepay/domain"
import type { CurrencyCode } from "@zepay/domain"
import { Effect, Option, Schema } from "effect"
import {
  ConfirmPayment,
  LoadQuote,
  LoadSession,
  OpenSession,
  PaymentPageMessage,
  PaymentPageNoDeps,
  TokenizeCard
} from "../src/PaymentPage.ts"
import { summaryWith, tokenizedCard, fixturePayments } from "./fixture.ts"

const productId = Schema.decodeSync(ProductId)("prod_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const sessionId = Schema.decodeSync(CheckoutSessionId)("cs_0BJS07ENW3AHRZ6DMV29GQY5CK")
const at = "2026-11-29T09:12:00.000Z"

const decodeQuote = Schema.decodeSync(PublicQuote)

const pictures = [
  "https://example.test/ledger-1.png",
  "https://example.test/ledger-2.png",
  "https://example.test/ledger-3.png"
]

interface PriceEntry {
  readonly id: string
  readonly type: "one_time" | "recurring"
  readonly amount: { readonly currency: CurrencyCode; readonly amount: string }
  readonly source: "set" | "converted"
  interval?: "month"
  from?: { readonly currency: "USD"; readonly amount: string }
  rate?: string
  rateAsOf?: string
}

const priceEntry = (overrides: {
  readonly currency?: CurrencyCode
  readonly source?: "set" | "converted"
  readonly recurring?: boolean
}): PriceEntry => {
  const entry: PriceEntry = {
    id: "price_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    type: overrides.recurring === true ? "recurring" : "one_time",
    amount: {
      currency: overrides.currency ?? "NGN",
      amount: overrides.source === "converted" ? "9900000" : "8000000"
    },
    source: overrides.source ?? "set"
  }
  if (overrides.source === "converted") {
    entry.from = { currency: "USD", amount: "500" }
  }
  if (overrides.recurring === true) {
    entry.interval = "month"
  }
  if (overrides.source === "converted") {
    entry.rate = "0.000625"
    entry.rateAsOf = at
  }
  return entry
}

const quote = (overrides: {
  readonly currency?: CurrencyCode
  readonly source?: "set" | "converted"
  readonly recurring?: boolean
  readonly imageCount?: number
} = {}) => {
  const currency = overrides.currency ?? "NGN"
  return decodeQuote({
    sellerName: "Ogunlesi & Sons",
    product: {
      id: productId,
      name: "Ledger",
      description: "A double-entry ledger for small shops",
      ...(pictures[0] === undefined ? undefined : { imageUrl: pictures[0] }),
      images: pictures.slice(0, overrides.imageCount ?? pictures.length)
    },
    currency,
    currencies: [
      { currency, source: "set" },
      ...(currency === "USD" ? [] : [{ currency: "USD" as const, source: "converted" as const }])
    ],
    prices: [priceEntry(overrides)]
  })
}

const props = {
  productId,
  currency: Option.none(),
  today: { year: 2026, month: 11 }
}

const payButton = (label: string) => HtmlLocator.role("button", { name: label })
const cardLabel = (name: string) => HtmlLocator.label(name)

const fillCard = (s: HtmlScene.Steps<typeof PaymentPageNoDeps, never>) =>
  s
    .type(cardLabel("Card number"), "4242424242424242")
    .type(cardLabel("Expiry (MM/YY)"), "12/29")
    .type(cardLabel("Security code"), "123")
    .type(cardLabel("Name on card"), "Ada Lovelace")

it.effect("shows the product, the price and the card fields in one step", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, props)
    s.expectExact(LoadQuote)
      .resolve(LoadQuote, PaymentPageMessage.LoadedQuote({ quote: quote({ recurring: true }) }))
      .expect(Locator.text("Ledger")).toExist()
      .expect(Locator.text("Ogunlesi & Sons")).toExist()
      .expect(Locator.text("₦80,000.00")).toExist()
      .expect(cardLabel("Card number")).toExist()
      .expect(cardLabel("Security code")).toExist()
      .expect(Locator.text("Mobile money")).toExist()
      .expect(payButton("Subscribe · ₦80,000.00 / month")).toExist()
      // One price is a summary row, not a choice.
      .expect(payButton("One-time")).toBeAbsent()
    assert.strictEqual(s.pending.length, 0)
    assert.strictEqual(Locator.textOf(s.root).includes("Converted"), false)
  }))

it.effect("offers mobile money only when the currency has a network", () =>
  Effect.gen(function* () {
    const usd = yield* HtmlScene.make(PaymentPageNoDeps, props)
    usd.expectExact(LoadQuote)
      .resolve(
        LoadQuote,
        PaymentPageMessage.LoadedQuote({ quote: quote({ currency: "USD", recurring: true }) })
      )
      .expect(HtmlLocator.role("button", { name: "Mobile money" })).toBeAbsent()
      .expect(cardLabel("Card number")).toExist()
      .expect(HtmlLocator.role("button", { name: "Bank" })).toExist()

    const xof = yield* HtmlScene.make(PaymentPageNoDeps, props)
    xof.expectExact(LoadQuote)
      .resolve(
        LoadQuote,
        PaymentPageMessage.LoadedQuote({ quote: quote({ currency: "XOF", recurring: true }) })
      )
      .click(HtmlLocator.role("button", { name: "Mobile money" }))
      .expect(HtmlLocator.role("button", { name: "Moov" })).toExist()
      .expect(HtmlLocator.role("button", { name: "Wave" })).toExist()
      .expect(HtmlLocator.role("button", { name: "Celtiis" })).toExist()
  }))

it.effect("shows one network as text instead of a one-item control", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, props)
    s.expectExact(LoadQuote)
      .resolve(
        LoadQuote,
        PaymentPageMessage.LoadedQuote({ quote: quote({ currency: "NGN", recurring: true }) })
      )
      .click(HtmlLocator.role("button", { name: "Mobile money" }))
      .expect(Locator.text("MTN Mobile Money")).toExist()
      .expect(HtmlLocator.role("button", { name: "MTN" })).toBeAbsent()
  }))

it.effect("renders every picture with thumbnails and draws no frame without one", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, props)
    s.expectExact(LoadQuote)
      .resolve(
        LoadQuote,
        PaymentPageMessage.LoadedQuote({ quote: quote({ recurring: true, imageCount: 3 }) })
      )
      .expect(HtmlLocator.role("img", { name: "Ledger" })).toExist()
      .expect(payButton("Show picture 1 of 3")).toExist()
      .expect(payButton("Show picture 3 of 3")).toExist()
      .click(payButton("Show picture 2 of 3"))
      .expect(payButton("Show picture 2 of 3")).toHaveAttribute("aria-pressed", "true")
      .expect(payButton("Show picture 1 of 3")).toHaveAttribute("aria-pressed", "false")

    const none = yield* HtmlScene.make(PaymentPageNoDeps, props)
    none
      .expectExact(LoadQuote)
      .resolve(
        LoadQuote,
        PaymentPageMessage.LoadedQuote({ quote: quote({ recurring: true, imageCount: 0 }) })
      )
      .expect(HtmlLocator.role("img", { name: "Ledger" })).toBeAbsent()
  }))

it.effect("labels a converted amount with the rate it came from", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, props)
    s.expectExact(LoadQuote)
      .resolve(
        LoadQuote,
        PaymentPageMessage.LoadedQuote({ quote: quote({ source: "converted", recurring: true }) })
      )
      .expect(Locator.text("Converted")).toExist()
      .expect(Locator.text("Converted from $5.00 at 0.000625")).toExist()
      .expect(Locator.text("₦99,000.00")).toExist()
  }))

it.effect("opens the session when the page loads for a one-time price", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, props)
    s.expectExact(LoadQuote)
      .resolve(LoadQuote, PaymentPageMessage.LoadedQuote({ quote: quote() }))
      .expectExact(OpenSession)
      .resolve(
        OpenSession,
        PaymentPageMessage.StartedSession({ session: sessionId, email: "" })
      )
      .expect(cardLabel("Card number")).toExist()
      .expect(cardLabel("Email")).toExist()
    fillCard(s)
      .click(payButton("Pay ₦80,000.00"))
      .expectExact(TokenizeCard)
      .resolve(TokenizeCard, PaymentPageMessage.TokenizedCard({ token: tokenizedCard }))
      .expectExact(ConfirmPayment)
      .resolve(
        ConfirmPayment,
        PaymentPageMessage.ConfirmedPayment({ payment: fixturePayments.paid })
      )
      .expectExact(LoadSession)
      .resolve(
        LoadSession,
        PaymentPageMessage.LoadedSession({
          payment: fixturePayments.paid,
          summary: summaryWith()
        })
      )
      .expect(Locator.text("Payment received")).toExist()
  }))

it.effect("asks for an email and the consent before a recurring payment", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, props)
    s.expectExact(LoadQuote)
      .resolve(LoadQuote, PaymentPageMessage.LoadedQuote({ quote: quote({ recurring: true }) }))
      .expect(cardLabel("Email")).toExist()
      .click(payButton("Subscribe · ₦80,000.00 / month"))
      .expect(Locator.text("Add an email so the merchant can send each renewal.")).toExist()
    assert.strictEqual(s.pending.length, 0)
  }))

it.effect("opens the session once the email and the consent are in", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, props)
    s.expectExact(LoadQuote)
      .resolve(LoadQuote, PaymentPageMessage.LoadedQuote({ quote: quote({ recurring: true }) }))
      .type(cardLabel("Email"), "ada@example.test")
      .childEmit(Checkbox, "consent", CheckboxEvents.Toggled({ checked: true }))
      .expectExact(OpenSession)
      .resolve(
        OpenSession,
        PaymentPageMessage.StartedSession({ session: sessionId, email: "ada@example.test" })
      )
    fillCard(s)
      .click(payButton("Subscribe · ₦80,000.00 / month"))
      .expectExact(TokenizeCard)
      .resolve(TokenizeCard, PaymentPageMessage.TokenizedCard({ token: tokenizedCard }))
      .expectExact(ConfirmPayment)
      .resolve(
        ConfirmPayment,
        PaymentPageMessage.ConfirmedPayment({ payment: fixturePayments.paid })
      )
      .expectExact(LoadSession)
      .resolve(
        LoadSession,
        PaymentPageMessage.LoadedSession({
          payment: fixturePayments.paid,
          summary: summaryWith()
        })
      )
      .expect(Locator.text("Payment received")).toExist()
  }))

it.effect("shows the payment received without leaving the page", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, props)
    s.expectExact(LoadQuote)
      .resolve(LoadQuote, PaymentPageMessage.LoadedQuote({ quote: quote() }))
      .expectExact(OpenSession)
      .resolve(
        OpenSession,
        PaymentPageMessage.StartedSession({ session: sessionId, email: "" })
      )
    fillCard(s)
      .click(payButton("Pay ₦80,000.00"))
      .expectExact(TokenizeCard)
      .resolve(TokenizeCard, PaymentPageMessage.TokenizedCard({ token: tokenizedCard }))
      .expectExact(ConfirmPayment)
      .resolve(
        ConfirmPayment,
        PaymentPageMessage.ConfirmedPayment({ payment: fixturePayments.paid })
      )
      .expectExact(LoadSession)
      .resolve(
        LoadSession,
        PaymentPageMessage.LoadedSession({
          payment: fixturePayments.paid,
          summary: summaryWith()
        })
      )
      .expect(Locator.text("Payment received")).toExist()
      .expect(Locator.text("Reference")).toExist()
  }))
