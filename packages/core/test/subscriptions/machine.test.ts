import { Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  InvalidSubscriptionTransition,
  MerchantId,
  PaymentId,
  PriceId,
  ProductId,
  SubscriptionId,
  Timestamp,
  makeMoney
} from "@zepay/domain"
import type { Subscription } from "@zepay/domain"
import { transitionSubscription } from "../../src/subscriptions/machine.ts"
import type { SubscriptionCommand } from "../../src/subscriptions/machine.ts"
import { addDays, periodEndOf } from "../../src/subscriptions/period.ts"

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

const ulidBody = (index: number): string => {
  let value = BigInt(index)
  let body = ""
  for (let position = 0; position < 26; position += 1) {
    body = `${CROCKFORD.charAt(Number(value % 32n))}${body}`
    value = value / 32n
  }
  return body
}

const subscriptionIdAt = (index: number): SubscriptionId =>
  Schema.decodeSync(SubscriptionId)(`sub_${ulidBody(index)}`)

const at = (iso: string): Timestamp => Schema.decodeSync(Timestamp)(iso)

const create = (atValue: Timestamp, index = 1): SubscriptionCommand => ({
  _tag: "create_subscription",
  subscriptionId: subscriptionIdAt(index),
  merchantId: Schema.decodeSync(MerchantId)(`mer_${ulidBody(index)}`),
  productId: Schema.decodeSync(ProductId)(`prod_${ulidBody(index)}`),
  priceId: Schema.decodeSync(PriceId)(`price_${ulidBody(index)}`),
  subscriberEmail: "shopper@example.test",
  amount: makeMoney(500_000n, "NGN"),
  interval: "month",
  methodKind: "card",
  at: atValue
})

const paymentId = Schema.decodeSync(PaymentId)("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")

const activate = (atValue: Timestamp): SubscriptionCommand => ({
  _tag: "activate_subscription",
  at: atValue,
  paymentId
})

const renew = (atValue: Timestamp): SubscriptionCommand => ({
  _tag: "renew_subscription",
  at: atValue,
  paymentId
})

const miss = (atValue: Timestamp): SubscriptionCommand => ({ _tag: "miss_renewal", at: atValue })

const cancel = (atValue: Timestamp): SubscriptionCommand => ({
  _tag: "cancel_subscription",
  at: atValue
})

const end = (atValue: Timestamp): SubscriptionCommand => ({ _tag: "end_subscription", at: atValue })

type TransitionResult = Subscription | InvalidSubscriptionTransition

const isFailure = (value: TransitionResult): value is InvalidSubscriptionTransition =>
  "_tag" in value && value._tag === "InvalidSubscriptionTransition"

const ok = (value: TransitionResult): Subscription => {
  if (isFailure(value)) {
    throw new Error(`unexpected transition failure ${value.from} -> ${value.to}`)
  }
  return value
}

const run = (commands: ReadonlyArray<SubscriptionCommand>): Subscription => {
  let current = Option.none<Subscription>()
  for (const command of commands) {
    current = Option.some(ok(transitionSubscription(current, command)))
  }
  return Option.getOrThrow(current)
}

const failed = (
  current: Subscription,
  command: SubscriptionCommand
): InvalidSubscriptionTransition => {
  const next = transitionSubscription(Option.some(current), command)
  if (!isFailure(next)) {
    throw new Error("expected the transition to be refused")
  }
  return next
}

const started = (): Subscription =>
  run([create(at("2026-01-31T10:00:00.000Z")), activate(at("2026-01-31T10:00:00.000Z"))])

describe("the subscription lifecycle", () => {
  it("starts incomplete, then active on the first paid period", () => {
    const created = run([create(at("2026-01-31T10:00:00.000Z"))])
    expect(created.state).toBe("incomplete")
    expect(created.periodIndex).toBe(1)
    expect(created.currentPeriodEnd).toEqual(periodEndOf(created.anchorAt, 1, "month"))

    const active = run([create(at("2026-01-31T10:00:00.000Z")), activate(at("2026-01-31T10:00:00.000Z"))])
    expect(active.state).toBe("active")
    expect(active.firstPaymentId).toBe(paymentId)
    expect(active.currentPeriodStart).toEqual(active.anchorAt)
  })

  it("renews into the next anchored period and clears the grace", () => {
    const active = started()
    const paid = run([
      create(at("2026-01-31T10:00:00.000Z")),
      activate(at("2026-01-31T10:00:00.000Z")),
      miss(at("2026-02-28T10:00:00.000Z")),
      renew(at("2026-03-01T10:00:00.000Z"))
    ])
    expect(paid.state).toBe("active")
    expect(paid.periodIndex).toBe(2)
    expect(paid.currentPeriodStart).toEqual(active.currentPeriodEnd)
    expect(paid.currentPeriodEnd).toEqual(periodEndOf(active.anchorAt, 2, "month"))
    expect(paid.graceEndsAt).toBeUndefined()
  })

  it("enters a seven-day grace after a missed renewal and keeps it on a repeat", () => {
    const active = started()
    const missed = run([
      create(at("2026-01-31T10:00:00.000Z")),
      activate(at("2026-01-31T10:00:00.000Z")),
      miss(at("2026-02-28T10:00:00.000Z"))
    ])
    expect(missed.state).toBe("past_due")
    expect(missed.graceEndsAt).toEqual(addDays(active.currentPeriodEnd, 7))

    const repeated = transitionSubscription(Option.some(missed), miss(at("2026-03-02T10:00:00.000Z")))
    expect(repeated).not.toBeInstanceOf(InvalidSubscriptionTransition)
    expect(ok(repeated).graceEndsAt).toEqual(missed.graceEndsAt)
  })

  it("cancels at period end without ending the paid period early", () => {
    const active = started()
    const canceling = run([
      create(at("2026-01-31T10:00:00.000Z")),
      activate(at("2026-01-31T10:00:00.000Z")),
      cancel(at("2026-02-10T10:00:00.000Z"))
    ])
    expect(canceling.state).toBe("canceling")
    expect(canceling.cancelAtPeriodEnd).toBe(true)
    expect(canceling.currentPeriodEnd).toEqual(active.currentPeriodEnd)

    const ended = transitionSubscription(Option.some(canceling), end(at("2026-02-28T10:00:00.000Z")))
    expect(ok(ended).state).toBe("ended")
  })

  it("refuses to renew a canceling subscription", () => {
    const canceling = run([
      create(at("2026-01-31T10:00:00.000Z")),
      activate(at("2026-01-31T10:00:00.000Z")),
      cancel(at("2026-02-10T10:00:00.000Z"))
    ])
    expect(failed(canceling, renew(at("2026-02-28T10:00:00.000Z"))).to).toBe("ended")
  })

  it("treats the end as terminal for every money-moving command", () => {
    const ended = run([
      create(at("2026-01-31T10:00:00.000Z")),
      activate(at("2026-01-31T10:00:00.000Z")),
      end(at("2026-02-28T10:00:00.000Z"))
    ])
    expect(ended.state).toBe("ended")
    for (const command of [
      activate(at("2026-03-01T00:00:00.000Z")),
      renew(at("2026-03-01T00:00:00.000Z")),
      miss(at("2026-03-01T00:00:00.000Z")),
      cancel(at("2026-03-01T00:00:00.000Z"))
    ]) {
      expect(failed(ended, command).from).toBe("ended")
    }

    const again = transitionSubscription(Option.some(ended), end(at("2026-03-02T00:00:00.000Z")))
    expect(ok(again).state).toBe("ended")
  })

  it("never lets a random command sequence move backwards or revive an ended subscription", () => {
    let seed = 7
    const next = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_647
      return seed
    }
    const commands: ReadonlyArray<(value: Timestamp) => SubscriptionCommand> = [
      activate,
      renew,
      miss,
      cancel,
      end
    ]
    for (let round = 0; round < 250; round += 1) {
      let current = Option.some(run([create(at("2026-01-15T00:00:00.000Z"))]))
      for (let step = 0; step < 20; step += 1) {
        const command = commands[next() % commands.length]
        if (command === undefined) {
          continue
        }
        const value = command(at(`2026-0${1 + (step % 9)}-15T00:00:00.000Z`))
        const result = transitionSubscription(current, value)
        if (isFailure(result)) {
          if (Option.isSome(current) && current.value.state === "ended") {
            expect(result.from).toBe("ended")
          }
          continue
        }
        if (Option.isSome(current) && current.value.state === "ended") {
          expect(result.state).toBe("ended")
        }
        if (Option.isSome(current)) {
          expect(result.periodIndex).toBeGreaterThanOrEqual(current.value.periodIndex)
        }
        current = Option.some(result)
      }
    }
  })
})
