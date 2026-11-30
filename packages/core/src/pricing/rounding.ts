import type { CurrencyCode } from "@zepay/domain"
import { divideRoundHalfUp } from "./decimal.ts"

export type RoundingStyle =
  | { readonly kind: "step"; readonly step: bigint }
  // A converted price lands on the nearest whole unit, or one minor unit below
  // it, whichever is closer: $11.00 or $10.99, never $10.73.
  | { readonly kind: "whole_or_charm"; readonly charmOffset: bigint }

/**
 * The clean amount each currency rounds a converted price to. Sellers who set
 * a currency price are never rounded; only conversion borrows this table.
 *
 * - NGN: whole hundreds of naira, the increments Nigerian prices are written in.
 * - XOF/XAF: whole 500 CFA francs, the note-sized step those currencies use.
 * - KES: whole 50 shillings.
 * - GHS/ZAR: whole units.
 * - JPY: whole hundreds of yen.
 * - KWD: whole dinars (three decimals, so one dinar is 1000 fils).
 * - USD/EUR/GBP: the nearest whole unit or its 0.99 charm price.
 */
export const roundingRules: Record<CurrencyCode, RoundingStyle> = {
  NGN: { kind: "step", step: 10_000n },
  GHS: { kind: "step", step: 100n },
  KES: { kind: "step", step: 5000n },
  ZAR: { kind: "step", step: 100n },
  XOF: { kind: "step", step: 500n },
  XAF: { kind: "step", step: 500n },
  RWF: { kind: "step", step: 100n },
  UGX: { kind: "step", step: 100n },
  ZMW: { kind: "step", step: 100n },
  USD: { kind: "whole_or_charm", charmOffset: 1n },
  EUR: { kind: "whole_or_charm", charmOffset: 1n },
  GBP: { kind: "whole_or_charm", charmOffset: 1n },
  JPY: { kind: "step", step: 100n },
  KWD: { kind: "step", step: 1000n }
}

const nearest = (amount: bigint, target: bigint): bigint => {
  const difference = amount - target
  return difference < 0n ? -difference : difference
}

/**
 * Rounds a converted amount to the currency's clean step. A positive amount
 * never rounds down to zero: a price that would become free becomes the
 * smallest clean amount instead.
 */
export const cleanAmount = (amountMinor: bigint, currency: CurrencyCode): bigint => {
  if (amountMinor <= 0n) {
    return 0n
  }
  const rule = roundingRules[currency]
  switch (rule.kind) {
    case "step": {
      const rounded = divideRoundHalfUp(amountMinor, rule.step) * rule.step
      return rounded === 0n ? rule.step : rounded
    }
    case "whole_or_charm": {
      const whole = divideRoundHalfUp(amountMinor, 100n) * 100n
      const charm = whole - rule.charmOffset
      if (charm <= 0n) {
        return 100n
      }
      return nearest(amountMinor, charm) < nearest(amountMinor, whole) ? charm : whole
    }
  }
}
