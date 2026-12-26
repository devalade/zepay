import { assert, it } from "@effect/vitest"
import type { RoutingSimulationRequest } from "@zepay/api-spec"
import { RefundId, SubscriptionId } from "@zepay/domain"
import { Effect, Schema } from "effect"
import { describeFailure } from "../src/domain/failure.ts"
import { layerMock, mockAccountIds, mockIds } from "../src/sdk/Mock.ts"
import { Zepay } from "../src/sdk/Zepay.ts"
import type { ZepayFailure } from "../src/sdk/Zepay.ts"

const unknownSubscription = Schema.decodeSync(SubscriptionId)("sub_01J99999999999999999999999")
const unknownRefund = Schema.decodeSync(RefundId)("ref_01J99999999999999999999999")

const developerWords = /mock|layer|implement|\w+\.\w+\(?/iu

const messageOf = <A, R>(failing: Effect.Effect<A, ZepayFailure, R>) =>
  failing.pipe(Effect.flip, Effect.map((failure) => failure.message))

it.effect("explains in plain words what the demo cannot do", () =>
  Effect.gen(function* () {
    const zepay = yield* Zepay
    const money = { currency: "NGN", amount: 1000n } as const
    const messages = yield* Effect.all(
      [
        messageOf(zepay.auth.requestEmailLink("a@b.test")),
        messageOf(zepay.auth.signOut()),
        messageOf(zepay.payments.create({ amount: money })),
        messageOf(zepay.payments.confirm(mockIds.payment)),
        messageOf(zepay.payments.capture(mockIds.payment, {})),
        messageOf(zepay.payments.cancel(mockIds.payment)),
        messageOf(zepay.refunds.create({ paymentId: mockIds.payment })),
        messageOf(zepay.refunds.get(unknownRefund)),
        messageOf(zepay.payouts.create({
          amount: money,
          recipient: { name: "Ada", phoneNumber: "+2348012345678", network: "mtn", country: "NG" }
        })),
        messageOf(zepay.subscriptions.get(unknownSubscription)),
        messageOf(zepay.subscriptions.cancel(unknownSubscription)),
        messageOf(zepay.publicSubscriptions.get("token")),
        messageOf(zepay.publicSubscriptions.cancel("token"))
      ]
    )
    for (const message of messages) {
      assert.notMatch(message, developerWords)
    }
  }).pipe(Effect.provide(layerMock)))

it.effect("shows the demo's own words when a payment cannot be captured", () =>
  Effect.gen(function* () {
    const zepay = yield* Zepay
    const described = describeFailure(yield* Effect.flip(zepay.payments.capture(mockIds.payment, {})))
    assert.strictEqual(described.title, "The demo cannot capture payments")
    assert.strictEqual(described.action, "Sign in to capture one.")
    assert.isUndefined(described.code)
  }).pipe(Effect.provide(layerMock)))

const sampleSize = 1000

const picksOf = (request: Omit<RoutingSimulationRequest, "sampleSize" | "currency">) =>
  Effect.gen(function* () {
    const zepay = yield* Zepay
    const run = yield* zepay.routing.simulate({
      ...request,
      currency: request.amount.currency,
      sampleSize
    })
    assert.strictEqual(run.results.reduce((total, entry) => total + entry.selections, 0), sampleSize)
    return run.results.map((entry) => entry.connectorAccountId)
  }).pipe(Effect.provide(layerMock))

it.effect("sends a simulated NGN card payment only to accounts that can take it", () =>
  Effect.gen(function* () {
    const picked = yield* picksOf({
      amount: { currency: "NGN", amount: 25_000n },
      method: "card",
      country: "NG"
    })
    assert.notInclude(picked, mockAccountIds.fedapay)
    assert.notInclude(picked, mockAccountIds.pawapay)
  }))

it.effect("sends a simulated XOF mobile money payment to the XOF accounts", () =>
  Effect.gen(function* () {
    const picked = yield* picksOf({
      amount: { currency: "XOF", amount: 25_000n },
      method: "mobile_money",
      country: "BJ"
    })
    assert.include(picked, mockAccountIds.fedapay)
    assert.include(picked, mockAccountIds.pawapay)
    assert.notInclude(picked, mockAccountIds.flutterwave)
  }))

it.effect("returns no results when no account is eligible", () =>
  Effect.gen(function* () {
    const zepay = yield* Zepay
    const run = yield* zepay.routing.simulate({
      amount: { currency: "XOF", amount: 25_000n },
      currency: "XOF",
      method: "mobile_money",
      country: "US",
      sampleSize
    })
    const simulatorOnly = run.results.filter((entry) => entry.connectorAccountId !== mockAccountIds.simulator)
    assert.deepStrictEqual(simulatorOnly, [])
    yield* zepay.connectorAccounts.update(mockAccountIds.simulator, { status: "disabled" })
    const none = yield* zepay.routing.simulate({
      amount: { currency: "XOF", amount: 25_000n },
      currency: "XOF",
      method: "mobile_money",
      country: "US",
      sampleSize
    })
    assert.deepStrictEqual(none.results, [])
  }).pipe(Effect.provide(layerMock)))

it.effect("shows the demo's refunded money on the payment it came from", () =>
  Effect.gen(function* () {
    const zepay = yield* Zepay
    const payment = yield* zepay.payments.get(mockIds.payment)
    const listed = yield* zepay.payments.list({ group: "refunded" })
    const counts = yield* zepay.payments.counts()

    assert.deepStrictEqual(payment.refunded, { currency: "NGN", amount: 612_500n })
    assert.deepStrictEqual(listed.data.map((entry) => entry.id), [mockIds.payment])
    assert.strictEqual(counts.refunded, 1)
  }).pipe(Effect.provide(layerMock)))

it.effect("counts the demo payments waiting on the merchant and on others", () =>
  Effect.gen(function* () {
    const zepay = yield* Zepay
    const counts = yield* zepay.payments.counts()
    const mine = yield* zepay.payments.list({ group: "needs_you", limit: 100 })
    const theirs = yield* zepay.payments.list({ group: "waiting", limit: 100 })

    assert.strictEqual(mine.data.length, counts.needsYou)
    assert.strictEqual(theirs.data.length, counts.waiting)
    assert.isAbove(counts.needsYou, 0)
    assert.isAbove(counts.waiting, 0)
  }).pipe(Effect.provide(layerMock)))

it.effect("finds a demo payment by the shopper's email in any letter case", () =>
  Effect.gen(function* () {
    const zepay = yield* Zepay
    const found = yield* zepay.payments.list({ q: "ADAEZE.Okafor@example.com" })

    assert.deepStrictEqual(found.data.map((payment) => payment.id), [mockIds.payment])
  }).pipe(Effect.provide(layerMock)))

it.effect("filters demo payments and counts by how the shopper paid", () =>
  Effect.gen(function* () {
    const zepay = yield* Zepay
    const listed = yield* zepay.payments.list({ method: "mtn", limit: 100 })
    const counts = yield* zepay.payments.counts({ method: "mtn" })

    assert.isAbove(listed.data.length, 0)
    assert.strictEqual(counts.all, listed.data.length)
    for (const payment of listed.data) {
      assert.strictEqual(payment.paymentMethod?._tag, "mobile_money")
    }
  }).pipe(Effect.provide(layerMock)))

const sum = (rows: ReadonlyArray<{ readonly volume: { readonly amount: bigint } }>) =>
  rows.reduce((total, row) => total + row.volume.amount, 0n)

it.effect("splits the demo's volume by day and by method without losing money", () =>
  Effect.gen(function* () {
    const zepay = yield* Zepay
    const overview = yield* zepay.analytics.overview()
    const total = overview.volume.reduce((amount, entry) => amount + entry.amount, 0n)

    assert.strictEqual(sum(overview.byDay), total)
    assert.strictEqual(sum(overview.byMethod), total)
    assert.deepStrictEqual(overview.byDay.map((row) => row.day), overview.byDay.map((row) => row.day).toSorted())
  }).pipe(Effect.provide(layerMock)))

it.effect("renames the demo merchant and refuses a blank name", () =>
  Effect.gen(function* () {
    const zepay = yield* Zepay
    const renamed = yield* zepay.merchant.update({ name: "  Ada Stores  " })
    const read = yield* zepay.merchant.get()
    const refused = yield* messageOf(zepay.merchant.update({ name: "   " }))

    assert.strictEqual(renamed.name, "Ada Stores")
    assert.strictEqual(read.name, "Ada Stores")
    assert.strictEqual(refused, "Use a name of 1 to 60 characters.")
  }).pipe(Effect.provide(layerMock)))
