import type { PaymentError, PaymentEvent } from "@zepay/domain"
import { it } from "@effect/vitest"
import { Arbitrary, Effect, Option } from "effect"
import { expect } from "vitest"
import { fold, foldFrom } from "../../src/payment/fold.ts"
import type { PaymentCommand as PaymentCommandType } from "../../src/payment/commands.ts"
import type { Payment } from "../../src/payment/state.ts"
import { transition } from "../../src/payment/transition.ts"
import { StepSchema, card, harness, interpret, refundIdAt } from "../support.ts"

const Script = Arbitrary.array(Arbitrary.schema(StepSchema), { maxLength: 24 })

const assertStepwise = (
  commands: ReadonlyArray<PaymentCommandType>
): Effect.Effect<Payment, PaymentError> =>
  Effect.gen(function* () {
    let live: Option.Option<Payment> = Option.none()
    const events: Array<PaymentEvent> = []
    for (const command of commands) {
      const [next, emitted] = yield* transition(live, command)
      events.push(...emitted)
      expect(emitted).toHaveLength(1)
      expect(fold(events)).toEqual(Option.some(next))
      expect(fold(events.toReversed())).toEqual(Option.some(next))
      live = Option.some(next)
    }
    return Option.getOrThrow(live)
  })

it.effect("fold reproduces the live aggregate after every accepted command", () =>
  Effect.gen(function* () {
    const h = harness()
    const [created, createdEvents] = yield* transition(Option.none(), h.createWithMethod(card))
    let live = created
    const events: Array<PaymentEvent> = [...createdEvents]
    expect(fold(events)).toEqual(Option.some(live))

    const refund = refundIdAt(2000)
    const commands: ReadonlyArray<PaymentCommandType> = [
      h.confirm(),
      h.recordAttempt(h.attempt("pending")),
      h.requireAction(),
      h.completeAction(),
      h.recordAttempt(h.attempt("authorized")),
      h.authorize(10_000n),
      h.capture(4000n),
      h.capture(6000n),
      h.refund(3000n, refund),
      h.settle(refund, "succeeded")
    ]
    for (const command of commands) {
      const [next, emitted] = yield* transition(Option.some(live), command)
      events.push(...emitted)
      expect(fold(events)).toEqual(Option.some(next))
      expect(fold(events.toReversed())).toEqual(Option.some(next))
      expect(emitted[0]?.sequence).toBe(live.lastSequence + 1)
      expect(emitted.every((event) => event.intentId === next.intent.id)).toBe(true)
      live = next
    }
    expect(live.intent.state).toBe("succeeded")
    expect(live.authorized.amount).toBe(10_000n)
    expect(live.captured.amount).toBe(10_000n)
    expect(live.refunds[0]?.state).toBe("succeeded")
  })
)

it.effect("fold tracks a cancellation that releases the remaining authorization", () =>
  Effect.gen(function* () {
    const h = harness()
    const payment = yield* assertStepwise([
      h.createWithMethod(card),
      h.confirm(),
      h.authorize(10_000n),
      h.capture(2000n),
      h.cancelWithReason("customer asked"),
      h.refund(1000n, refundIdAt(2001))
    ])
    expect(payment.intent.state).toBe("canceled")
    expect(payment.authorized.amount).toBe(10_000n)
    expect(payment.captured.amount).toBe(2000n)
    expect(payment.refunds).toHaveLength(1)
  })
)

it.effect("folds an appended log from the last sequence without double counting", () =>
  Effect.gen(function* () {
    const h = harness()
    const [created, createdEvents] = yield* transition(Option.none(), h.createWithMethod(card))
    const commands: ReadonlyArray<PaymentCommandType> = [
      h.confirm(),
      h.authorize(10_000n),
      h.capture(4000n),
      h.capture(6000n),
      h.refund(3000n, refundIdAt(3001)),
      h.settle(refundIdAt(3001), "succeeded")
    ]
    const events: Array<PaymentEvent> = [...createdEvents]
    let live = created
    for (const command of commands) {
      const [next, emitted] = yield* transition(Option.some(live), command)
      events.push(...emitted)
      live = next
    }
    const split = Math.floor(events.length / 2)
    const head = events.slice(0, split)
    const tail = events.slice(split)
    expect(foldFrom(fold(head), tail)).toEqual(fold(events))
    expect(foldFrom(fold(head), events)).toEqual(fold(events))
    expect(fold(events)).toEqual(Option.some(live))
  })
)

it.effect.prop(
  "fold equals the live aggregate for any accepted command sequence",
  { script: Script },
  ({ script }) =>
    Effect.gen(function* () {
      const h = harness()
      const [created, createdEvents] = yield* transition(Option.none(), h.createWithMethod(card))
      let live = created
      const events: Array<PaymentEvent> = [...createdEvents]
      for (const [index, step] of script.entries()) {
        const command = interpret(h, live, step, refundIdAt(1000 + index))
        if (Option.isNone(command)) {
          continue
        }
        const [next, emitted] = yield* transition(Option.some(live), command.value)
        events.push(...emitted)
        expect(emitted).toHaveLength(1)
        expect(emitted[0]?.sequence).toBe(live.lastSequence + 1)
        expect(fold(events)).toEqual(Option.some(next))
        expect(fold(events.toReversed())).toEqual(Option.some(next))
        expect(next.captured.amount <= next.authorized.amount).toBe(true)
        live = next
      }
      expect(fold(events)).toEqual(Option.some(live))
    }),
  { arbitrary: { runs: 60, seed: 11 } }
)
