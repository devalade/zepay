// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { PublicCheckoutRequest, PublicQuote } from "@zepay/api-spec"
import { Checkbox, CheckboxEvents } from "@zepay/ui"
import { ProductId } from "@zepay/domain"
import { Effect, Option, Schema } from "effect"
import { LoadQuote, PaymentPageMessage, PaymentPageNoDeps, StartPayment } from "../src/PaymentPage.ts"

const productId = Schema.decodeSync(ProductId)("prod_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const at = "2026-11-29T09:12:00.000Z"

const decodeQuote = Schema.decodeSync(PublicQuote)

interface PriceEntry {
  readonly id: string
  readonly type: "one_time" | "recurring"
  readonly amount: { readonly currency: "NGN"; readonly amount: string }
  readonly source: "set" | "converted"
  interval?: "month"
  from?: { readonly currency: "USD"; readonly amount: string }
  rate?: string
  rateAsOf?: string
}

const priceEntry = (overrides: {
  readonly source?: "set" | "converted"
  readonly recurring?: boolean
}): PriceEntry => {
  const entry: PriceEntry = {
    id: "price_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    type: overrides.recurring === true ? "recurring" : "one_time",
    amount: { currency: "NGN", amount: overrides.source === "converted" ? "9900000" : "8000000" },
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

const quote = (overrides: { readonly source?: "set" | "converted"; readonly recurring?: boolean } = {}) =>
  decodeQuote({
    sellerName: "Ogunlesi & Sons",
    product: {
      id: productId,
      name: "Ledger",
      description: "A double-entry ledger for small shops",
      imageUrl: "https://example.test/ledger.png"
    },
    currency: "NGN",
    currencies: [
      { currency: "NGN", source: "set" },
      { currency: "USD", source: "converted" }
    ],
    prices: [priceEntry(overrides)]
  })

const props = { productId, currency: Option.none() }

it.effect("shows the product, the price in the shopper's currency and no converted hint on a set price", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, props)
    s.expectExact(LoadQuote)
      .resolve(LoadQuote, PaymentPageMessage.LoadedQuote({ quote: quote() }))
      .expect(Locator.text("Ledger")).toExist()
      .expect(Locator.text("Ogunlesi & Sons")).toExist()
      .expect(Locator.text("₦80,000.00")).toExist()
      .expect(HtmlLocator.role("button", { name: "Continue · ₦80,000.00" })).toExist()
      // One price is a summary row, not a choice.
      .expect(HtmlLocator.role("button", { name: "One-time" })).toBeAbsent()
    assert.strictEqual(Locator.textOf(s.root).includes("Converted"), false)
  }))

it.effect("labels a converted amount with the rate it came from", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, props)
    s.expectExact(LoadQuote)
      .resolve(LoadQuote, PaymentPageMessage.LoadedQuote({ quote: quote({ source: "converted" }) }))
      .expect(Locator.text("Converted")).toExist()
      .expect(Locator.text("Converted from $5.00 at 0.000625")).toExist()
      .expect(Locator.text("₦99,000.00")).toExist()
  }))

it.effect("asks for an email before starting a recurring payment", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, props)
    s.expectExact(LoadQuote)
      .resolve(LoadQuote, PaymentPageMessage.LoadedQuote({ quote: quote({ recurring: true }) }))
      .expect(HtmlLocator.label("Email")).toExist()
      .click(HtmlLocator.role("button", { name: "Continue · ₦80,000.00" }))
      .expect(Locator.text("Add an email so the merchant can send each renewal.")).toExist()
    assert.strictEqual(s.pending.length, 0)
  }))

it.effect("starts one payment for the picked price and currency", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(PaymentPageNoDeps, props)
    s.expectExact(LoadQuote)
      .resolve(LoadQuote, PaymentPageMessage.LoadedQuote({ quote: quote({ recurring: true }) }))
      .type(HtmlLocator.label("Email"), "ada@example.test")
      .childEmit(Checkbox, "consent", CheckboxEvents.Toggled({ checked: true }))
      .click(HtmlLocator.role("button", { name: "Continue · ₦80,000.00" }))
      .expectExact(StartPayment)
    const pending = s.pending[0]?.command
    assert.strictEqual(pending?.name, "paymentPage/StartPayment")
    const args = Schema.decodeUnknownOption(
      Schema.Struct({ productId: ProductId, request: PublicCheckoutRequest })
    )(pending?.args)
    assert.ok(Option.isSome(args))
    assert.strictEqual(args.value.productId, productId)
    assert.strictEqual(args.value.request.priceId, "price_01ARZ3NDEKTSV4RRFFQ69G5FAV")
    assert.strictEqual(args.value.request.currency, "NGN")
    assert.strictEqual(args.value.request.email, "ada@example.test")
    assert.ok(args.value.request.requestKey.length > 0)
    s.resolve(StartPayment, PaymentPageMessage.StartedPayment({ checkoutUrl: "/checkout/?session=test" }))
  }))
