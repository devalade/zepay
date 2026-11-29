// @vitest-environment happy-dom
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { CheckoutSessionId, Timestamp } from "@zepay/domain"
import { CheckoutGateway } from "../src/api/Gateway.ts"
import type { CheckoutGatewayShape } from "../src/api/Gateway.ts"
import { checkoutComponent } from "../src/Checkout.ts"
import { fixturePayments, fixtureSessionId, fixtureSummary, tokenizedCard } from "./fixture.ts"

const pan = "4242424242424242"
const securityCode = "987"

const props = {
  sessionId: fixtureSessionId,
  returned: false,
  today: { year: 2026, month: 11 }
}

it.effect("pays with a card through the vault and nowhere else", () =>
  Effect.gen(function* () {
    const numbers: Array<string> = []
    const codes: Array<string> = []
    const gateway: CheckoutGatewayShape = {
      loadCheckout: () =>
        Effect.succeed({
          session: {
            id: Schema.decodeSync(CheckoutSessionId)("cs_0BJS07ENW3AHRZ6DMV29GQY5CK"),
            paymentId: fixturePayments.card.id,
            checkoutUrl: "/checkout/",
            createdAt: Schema.decodeSync(Timestamp)("2026-11-29T09:12:00.000Z"),
            expiresAt: Schema.decodeSync(Timestamp)("2026-11-29T10:12:00.000Z")
          },
          payment: fixturePayments.card,
          summary: fixtureSummary
        }),
      refreshPayment: () => Effect.succeed(fixturePayments.paid),
      tokenizeCard: (_session, card) => {
        numbers.push(card.number)
        codes.push(card.cvc)
        return Effect.succeed(tokenizedCard)
      },
      confirmPayment: () => Effect.succeed(fixturePayments.paid)
    }

    const play = yield* HtmlPlay.make(checkoutComponent(Layer.succeed(CheckoutGateway, gateway)), props)

    yield* play.type(HtmlLocator.label("Card number"), pan)
    yield* play.type(HtmlLocator.label("Expiry (MM/YY)"), "12/29")
    yield* play.type(HtmlLocator.label("Security code"), securityCode)
    yield* play.type(HtmlLocator.label("Name on card"), "Ada Lovelace")
    yield* play.click(HtmlLocator.role("button", { name: "Subscribe · ₦1,050.00 / month" }))
    yield* play.expect(Locator.text("Payment received")).toExist()

    assert.deepStrictEqual(numbers, [pan])
    assert.deepStrictEqual(codes, [securityCode])

    const serialized = play.root
      .log()
      .map((entry) =>
        JSON.stringify(entry, (_key: string, value: unknown) => (typeof value === "bigint" ? value.toString() : value))
      )
      .join("\n")
    assert.notInclude(serialized, pan)
    assert.notInclude(serialized, `"cvc":"${securityCode}"`)
  }).pipe(Effect.provide(TestHost.layer()))
)
