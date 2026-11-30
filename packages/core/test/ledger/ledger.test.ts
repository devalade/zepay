import { it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { expect } from "vitest"
import { LedgerEntry, ledgerAccounts, post } from "../../src/ledger/ledger.ts"
import type { PaymentCommand as PaymentCommandType } from "../../src/payment/commands.ts"
import type { Payment } from "../../src/payment/state.ts"
import { transition } from "../../src/payment/transition.ts"
import { card, decline, first, harness, intentId, merchantId, ngn, only, postFlow, refundIdAt, runCommands } from "../support.ts"

const sumMatching = (
  entries: ReadonlyArray<LedgerEntry>,
  account: LedgerEntry["account"],
  direction: LedgerEntry["direction"]
): bigint =>
  entries.reduce<bigint>(
    (total, entry) =>
      total + (entry.account === account && entry.direction === direction ? entry.money.amount : 0n),
    0n
  )

const debitTotal = (entries: ReadonlyArray<LedgerEntry>, account: LedgerEntry["account"]): bigint =>
  sumMatching(entries, account, "debit")

const creditTotal = (entries: ReadonlyArray<LedgerEntry>, account: LedgerEntry["account"]): bigint =>
  sumMatching(entries, account, "credit")

it.effect("holds authorized funds against the merchant receivable", () =>
  Effect.gen(function* () {
    const h = harness()
    const [created] = yield* transition(Option.none(), h.createWithMethod(card))
    const [confirmed] = yield* transition(Option.some(created), h.confirm())
    const [authorized, events] = yield* transition(Option.some(confirmed), h.authorize(10_000n))
    const event = only(events)
    expect(post(event, authorized)).toEqual([
      {
        eventId: event.eventId,
        intentId,
        merchantId,
        account: "authorized",
        direction: "debit",
        money: ngn(10_000n)
      },
      {
        eventId: event.eventId,
        intentId,
        merchantId,
        account: "merchant_receivable",
        direction: "credit",
        money: ngn(10_000n)
      }
    ])
  })
)

it.effect("converts a hold into captured funds", () =>
  Effect.gen(function* () {
    const h = harness()
    const [created] = yield* transition(Option.none(), h.createWithMethod(card))
    const [confirmed] = yield* transition(Option.some(created), h.confirm())
    const [authorized] = yield* transition(Option.some(confirmed), h.authorize(10_000n))
    const [captured, events] = yield* transition(Option.some(authorized), h.capture(4000n))
    const event = only(events)
    expect(post(event, captured)).toEqual([
      {
        eventId: event.eventId,
        intentId,
        merchantId,
        account: "captured",
        direction: "debit",
        money: ngn(4000n)
      },
      {
        eventId: event.eventId,
        intentId,
        merchantId,
        account: "authorized",
        direction: "credit",
        money: ngn(4000n)
      }
    ])
  })
)

it.effect("releases the uncaptured authorization when a payment is canceled", () =>
  Effect.gen(function* () {
    const h = harness()
    const captured = yield* runCommands([
      h.createWithMethod(card),
      h.confirm(),
      h.authorize(10_000n),
      h.capture(4000n)
    ])
    const [canceled, events] = yield* transition(Option.some(captured), h.cancel())
    const event = only(events)
    expect(post(event, canceled)).toEqual([
      {
        eventId: event.eventId,
        intentId,
        merchantId,
        account: "merchant_receivable",
        direction: "debit",
        money: ngn(6000n)
      },
      {
        eventId: event.eventId,
        intentId,
        merchantId,
        account: "authorized",
        direction: "credit",
        money: ngn(6000n)
      }
    ])
  })
)

it.effect("posts nothing for a pending refund and moves captured funds when it succeeds", () =>
  Effect.gen(function* () {
    const h = harness()
    const paid = yield* runCommands([
      h.createWithMethod(card),
      h.confirm(),
      h.authorize(10_000n),
      h.capture(10_000n)
    ])
    const [pending, pendingEvents] = yield* transition(Option.some(paid), h.refund(3000n, refundIdAt(3000)))
    expect(post(only(pendingEvents), pending)).toEqual([])
    const [settled, settledEvents] = yield* transition(
      Option.some(pending),
      h.settle(refundIdAt(3000), "succeeded")
    )
    const event = only(settledEvents)
    expect(post(event, settled)).toEqual([
      {
        eventId: event.eventId,
        intentId,
        merchantId,
        account: "refunded",
        direction: "debit",
        money: ngn(3000n)
      },
      {
        eventId: event.eventId,
        intentId,
        merchantId,
        account: "captured",
        direction: "credit",
        money: ngn(3000n)
      }
    ])
  })
)

it.effect("posts nothing for a refund that fails", () =>
  Effect.gen(function* () {
    const h = harness()
    const paid = yield* runCommands([
      h.createWithMethod(card),
      h.confirm(),
      h.authorize(10_000n),
      h.capture(10_000n)
    ])
    const [pending] = yield* transition(Option.some(paid), h.refund(3000n, refundIdAt(3001)))
    const [failed, events] = yield* transition(Option.some(pending), h.settle(refundIdAt(3001), "failed"))
    expect(post(only(events), failed)).toEqual([])
  })
)

it.effect("posts nothing for events that do not move money", () =>
  Effect.gen(function* () {
    const h = harness()
    const flow: ReadonlyArray<PaymentCommandType> = [
      h.createWithoutMethod(),
      h.attach(card),
      h.confirm(),
      h.requireAction(),
      h.completeAction(),
      h.recordAttempt(h.attempt("pending")),
      h.fail(decline)
    ]
    let current: Option.Option<Payment> = Option.none()
    const tags: Array<string> = []
    for (const command of flow) {
      const [next, events] = yield* transition(current, command)
      for (const event of events) {
        tags.push(event._tag)
        expect(post(event, next)).toEqual([])
      }
      current = Option.some(next)
    }
    expect(tags).toEqual([
      "payment_created",
      "payment_method_attached",
      "payment_confirmed",
      "action_required",
      "action_completed",
      "attempt_recorded",
      "payment_failed"
    ])
  })
)

it.effect("balances every currency across a captured and refunded flow", () =>
  Effect.gen(function* () {
    const h = harness()
    const entries = yield* postFlow([
      h.createWithMethod(card),
      h.confirm(),
      h.authorize(10_000n),
      h.capture(4000n),
      h.capture(6000n),
      h.refund(3000n, refundIdAt(3002)),
      h.settle(refundIdAt(3002), "succeeded")
    ])
    expect(entries.length).toBeGreaterThan(0)
    expect(entries.every((entry) => entry.money.amount > 0n)).toBe(true)
    expect(ledgerAccounts).toContain("fees")
    const totals = new Map<string, { debit: bigint; credit: bigint }>()
    for (const entry of entries) {
      const current = totals.get(entry.money.currency) ?? { debit: 0n, credit: 0n }
      totals.set(entry.money.currency, {
        debit: current.debit + (entry.direction === "debit" ? entry.money.amount : 0n),
        credit: current.credit + (entry.direction === "credit" ? entry.money.amount : 0n)
      })
    }
    for (const total of totals.values()) {
      expect(total.debit).toBe(total.credit)
    }
    expect(debitTotal(entries, "authorized")).toBe(creditTotal(entries, "authorized"))
    expect(debitTotal(entries, "captured")).toBe(10_000n)
    expect(creditTotal(entries, "captured")).toBe(3000n)
    expect(debitTotal(entries, "refunded")).toBe(3000n)
    expect(creditTotal(entries, "merchant_receivable")).toBe(10_000n)
  })
)

it.effect("posts an estimated attempt fee as a balanced pair", () =>
  Effect.gen(function*() {
    const h = harness()
    const [created] = yield* transition(Option.none(), h.createWithMethod(card))
    const [confirmed] = yield* transition(Option.some(created), h.confirm())
    const recorded = { ...h.attempt("authorized"), fee: { amount: ngn(175n), source: "estimated" as const } }
    const [next, events] = yield* transition(Option.some(confirmed), h.recordAttempt(recorded))
    const entries = post(only(events), next)
    expect(entries).toEqual([
      {
        eventId: only(events).eventId,
        intentId,
        merchantId,
        account: "fees",
        direction: "debit",
        money: ngn(175n)
      },
      {
        eventId: only(events).eventId,
        intentId,
        merchantId,
        account: "merchant_receivable",
        direction: "credit",
        money: ngn(175n)
      }
    ])
    expect(debitTotal(entries, "fees")).toBe(creditTotal(entries, "merchant_receivable"))
  })
)

it.effect("round-trips a ledger entry through its encoded form", () =>
  Effect.gen(function* () {
    const h = harness()
    const [created] = yield* transition(Option.none(), h.createWithMethod(card))
    const [confirmed] = yield* transition(Option.some(created), h.confirm())
    const [authorized, events] = yield* transition(Option.some(confirmed), h.authorize(10_000n))
    const entries = post(only(events), authorized)
    expect(entries).toHaveLength(2)
    const entry = first(entries)
    const encoded = Schema.encodeSync(LedgerEntry)(entry)
    expect(encoded.money.amount).toBe("10000")
    expect(Schema.decodeSync(LedgerEntry)(encoded)).toEqual(entry)
  })
)
