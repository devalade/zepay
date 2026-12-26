import { assert, it } from "@effect/vitest"
import { RefundId, SubscriptionId } from "@zepay/domain"
import { Effect, Schema } from "effect"
import { describeFailure } from "../src/domain/failure.ts"
import { layerMock, mockIds } from "../src/sdk/Mock.ts"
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
