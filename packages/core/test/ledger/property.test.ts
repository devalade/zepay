import { it } from "@effect/vitest"
import { Arbitrary, Effect, Option } from "effect"
import { expect } from "vitest"
import { post } from "../../src/ledger/ledger.ts"
import type { LedgerEntry } from "../../src/ledger/ledger.ts"
import { transition } from "../../src/payment/transition.ts"
import { StepSchema, card, harness, interpret, refundIdAt } from "../support.ts"

const Script = Arbitrary.array(Arbitrary.schema(StepSchema), { maxLength: 24 })

it.effect.prop(
  "keeps every posting balanced and every refund inside the captured amount",
  { script: Script },
  ({ script }) =>
    Effect.gen(function* () {
      const h = harness()
      const [created, createdEvents] = yield* transition(Option.none(), h.createWithMethod(card))
      let live = created
      const entries: Array<LedgerEntry> = []
      for (const event of createdEvents) {
        expect(post(event, created)).toEqual([])
      }
      for (const [index, step] of script.entries()) {
        const command = interpret(h, live, step, refundIdAt(4000 + index))
        if (Option.isNone(command)) {
          continue
        }
        const [next, emitted] = yield* transition(Option.some(live), command.value)
        for (const event of emitted) {
          const posted = post(event, next)
          for (const entry of posted) {
            expect(entry.money.amount > 0n).toBe(true)
            expect(entry.intentId).toBe(next.intent.id)
            expect(entry.merchantId).toBe(next.intent.merchantId)
          }
          entries.push(...posted)
        }
        live = next
      }

      const byCurrency = new Map<string, { debit: bigint; credit: bigint }>()
      const debits = new Map<string, bigint>()
      for (const entry of entries) {
        const current = byCurrency.get(entry.money.currency) ?? { debit: 0n, credit: 0n }
        byCurrency.set(entry.money.currency, {
          debit: current.debit + (entry.direction === "debit" ? entry.money.amount : 0n),
          credit: current.credit + (entry.direction === "credit" ? entry.money.amount : 0n)
        })
        if (entry.direction === "debit") {
          debits.set(entry.account, (debits.get(entry.account) ?? 0n) + entry.money.amount)
        }
      }
      for (const total of byCurrency.values()) {
        expect(total.debit).toBe(total.credit)
      }
      expect(debits.get("refunded") ?? 0n).toBeLessThanOrEqual(debits.get("captured") ?? 0n)
      expect(live.captured.amount).toBeLessThanOrEqual(live.authorized.amount)
      expect(live.captured.amount).toBeLessThanOrEqual(live.intent.amount.amount)
    }),
  { arbitrary: { runs: 60, seed: 21 } }
)
