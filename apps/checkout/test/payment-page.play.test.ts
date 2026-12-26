// @vitest-environment happy-dom
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import type { PublicCheckoutRequest } from "@zepay/api-spec"
import { ConnectorDeclined, ConnectorTimeout, ProductId } from "@zepay/domain"
import type { ConnectorError } from "@zepay/domain"
import { RequestFailed } from "@zepay/sdk"
import { Effect, Layer, Option, Schema } from "effect"
import { PaymentPageGateway } from "../src/api/PageGateway.ts"
import type { PaymentPageGatewayShape } from "../src/api/PageGateway.ts"
import { paymentPageComponent } from "../src/PaymentPage.ts"
import { decline, fixturePageGatewayLayer, fixturePayments, tokenizedCard } from "./fixture.ts"

const props = {
  productId: Schema.decodeSync(ProductId)("prod_01J00000000000000000000001"),
  currency: Option.none(),
  today: { year: 2026, month: 11 }
}

const pay = HtmlLocator.role("button", { name: "Subscribe · $4.99 / month" })

interface Calls {
  readonly requests: Array<PublicCheckoutRequest>
  readonly order: Array<string>
}

// The first card tokenization fails, as a dropped connection would.
const recordingGateway = (base: PaymentPageGatewayShape, calls: Calls): PaymentPageGatewayShape => ({
  ...base,
  openSession: (productId, request) => {
    calls.requests.push(request)
    calls.order.push("open")
    return base.openSession(productId, request)
  },
  tokenizeCard: () => {
    const failed = calls.order.includes("tokenize")
    calls.order.push("tokenize")
    return failed
      ? Effect.succeed(tokenizedCard)
      : Effect.fail(new RequestFailed({ reason: "transport", message: "offline" }))
  },
  confirmPayment: (session, method) => {
    calls.order.push("confirm")
    return base.confirmPayment(session, method)
  }
})

const openFailsOnce = (base: PaymentPageGatewayShape, calls: Calls): PaymentPageGatewayShape => ({
  ...recordingGateway(base, calls),
  openSession: (productId, request) => {
    calls.requests.push(request)
    return calls.requests.length === 1
      ? Effect.fail(new RequestFailed({ reason: "transport", message: "offline" }))
      : base.openSession(productId, request)
  }
})

const start = (wrap: typeof recordingGateway) =>
  Effect.gen(function* () {
    const calls: Calls = { requests: [], order: [] }
    const base = yield* PaymentPageGateway.pipe(Effect.provide(fixturePageGatewayLayer()))
    const play = yield* HtmlPlay.make(
      paymentPageComponent(Layer.succeed(PaymentPageGateway, wrap(base, calls))),
      props
    )
    yield* play.type(HtmlLocator.label("Email"), "ada@example.test")
    yield* play.click(HtmlLocator.role("checkbox"))
    yield* play.type(HtmlLocator.label("Card number"), "4242424242424242")
    yield* play.type(HtmlLocator.label("Expiry (MM/YY)"), "12/29")
    yield* play.type(HtmlLocator.label("Security code"), "123")
    yield* play.type(HtmlLocator.label("Name on card"), "Ada Lovelace")
    return { calls, play }
  })

it.effect("retries in the same session, then asks anew when the email changes", () =>
  Effect.gen(function* () {
    const { calls, play } = yield* start(recordingGateway)
    assert.deepStrictEqual(calls.order, [])
    yield* play.click(pay)
    yield* play.expect(Locator.text("We could not reach the payment service")).toExist()
    yield* play.click(pay)
    yield* play.expect(Locator.text("Payment received")).toExist()
    assert.deepStrictEqual(calls.order, ["open", "tokenize", "tokenize", "confirm"])
  }).pipe(Effect.provide(TestHost.layer()))
)

it.effect("opens again for a changed email, under the same page key", () =>
  Effect.gen(function* () {
    const { calls, play } = yield* start(recordingGateway)
    yield* play.click(pay)
    yield* play.type(HtmlLocator.label("Email"), "grace@example.test")
    yield* play.click(pay)
    yield* play.expect(Locator.text("Payment received")).toExist()
    assert.deepStrictEqual(calls.order, ["open", "tokenize", "open", "tokenize", "confirm"])
    assert.deepStrictEqual(
      calls.requests.map((request) => request.email),
      ["ada@example.test", "grace@example.test"]
    )
    assert.strictEqual(calls.requests[0]?.requestKey, calls.requests[1]?.requestKey)
  }).pipe(Effect.provide(TestHost.layer()))
)

it.effect("sends the same request again after a session that did not open", () =>
  Effect.gen(function* () {
    const { calls, play } = yield* start(openFailsOnce)
    yield* play.click(pay)
    yield* play.expect(Locator.text("We could not reach the payment service")).toExist()
    yield* play.click(pay)
    assert.strictEqual(calls.requests.length, 2)
    assert.deepStrictEqual(calls.requests[1], calls.requests[0])
  }).pipe(Effect.provide(TestHost.layer()))
)

// The first confirm fails and leaves its payment failed with this error.
const firstFails =
  (error: ConnectorError) =>
  (base: PaymentPageGatewayShape, calls: Calls): PaymentPageGatewayShape => ({
    ...base,
    openSession: (productId, request) => {
      calls.requests.push(request)
      return base.openSession(productId, request)
    },
    tokenizeCard: () => Effect.succeed(tokenizedCard),
    confirmPayment: (session, method) => {
      calls.order.push("confirm")
      return calls.order.length === 1 ? Effect.fail(decline) : base.confirmPayment(session, method)
    },
    loadSession: (session) =>
      calls.order.length === 1
        ? Effect.map(base.loadSession(session), (view) => ({
            ...view,
            payment: {
              ...fixturePayments.mobile,
              state: "failed" as const,
              attempts: fixturePayments.mobile.attempts.map((attempt) => ({ ...attempt, error }))
            }
          }))
        : base.loadSession(session)
  })

it.effect("pays with a second card after a decline, as a new payment", () =>
  Effect.gen(function* () {
    const { calls, play } = yield* start(
      firstFails(new ConnectorDeclined({ declineCode: "insufficient_funds", rawCode: "51", rawMessage: "Not enough funds" }))
    )
    yield* play.click(pay)
    yield* play.expect(Locator.text("You were not charged. Try again, or pay another way.")).toExist()
    yield* play.click(pay)
    yield* play.expect(Locator.text("Payment received")).toExist()
    assert.strictEqual(calls.requests.length, 2)
    assert.notStrictEqual(calls.requests[0]?.requestKey, calls.requests[1]?.requestKey)
  }).pipe(Effect.provide(TestHost.layer()))
)

it.effect("offers no second try when the first may have charged", () =>
  Effect.gen(function* () {
    const { calls, play } = yield* start(firstFails(new ConnectorTimeout()))
    yield* play.click(pay)
    yield* play.expect(pay).toBeAbsent()
    yield* play.expect(HtmlLocator.role("button", { name: "Try again" })).toBeAbsent()
    assert.strictEqual(calls.requests.length, 1)
  }).pipe(Effect.provide(TestHost.layer()))
)
