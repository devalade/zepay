import { describe, expect, it } from "@effect/vitest"
import { Arbitrary, Option, Schema } from "effect"
import {
  add,
  compare,
  currencies,
  exponentOf,
  formatMoney,
  fromMinor,
  isZero,
  makeMoney,
  Money,
  subtract,
  sum,
  toMinor
} from "../src/money.ts"

const decodeMoney = Schema.decodeSync(Money)
const encodeMoney = Schema.encodeSync(Money)
const moneyArbitrary = Arbitrary.schema(Money)

describe("currency table", () => {
  it("carries the real exponent per currency", () => {
    expect(exponentOf("NGN")).toBe(2)
    expect(exponentOf("XOF")).toBe(0)
    expect(exponentOf("RWF")).toBe(0)
    expect(exponentOf("UGX")).toBe(0)
    expect(exponentOf("ZMW")).toBe(2)
    expect(exponentOf("JPY")).toBe(0)
    expect(exponentOf("KWD")).toBe(3)
    expect(Object.keys(currencies)).toHaveLength(14)
  })
})

describe("toMinor and fromMinor", () => {
  it("scales major units exactly at the currency exponent", () => {
    expect(Option.getOrThrow(toMinor("1050.50", "NGN"))).toBe(105_050n)
    expect(Option.getOrThrow(toMinor("100", "JPY"))).toBe(100n)
    expect(Option.getOrThrow(toMinor("1.234", "KWD"))).toBe(1234n)
    expect(Option.getOrThrow(toMinor("-0.05", "USD"))).toBe(-5n)
  })

  it("rejects more fraction digits than the currency allows", () => {
    expect(Option.isNone(toMinor("1.5", "JPY"))).toBe(true)
    expect(Option.isNone(toMinor("1.234", "NGN"))).toBe(true)
    expect(Option.isNone(toMinor("1.0001", "KWD"))).toBe(true)
  })

  it("rejects non-decimal input", () => {
    expect(Option.isNone(toMinor("", "NGN"))).toBe(true)
    expect(Option.isNone(toMinor("1.", "NGN"))).toBe(true)
    expect(Option.isNone(toMinor(".5", "NGN"))).toBe(true)
    expect(Option.isNone(toMinor("1e3", "NGN"))).toBe(true)
    expect(Option.isNone(toMinor("abc", "NGN"))).toBe(true)
  })

  it("formats minor units back to the exact decimal string", () => {
    expect(fromMinor(105_050n, "NGN")).toBe("1050.50")
    expect(fromMinor(5n, "NGN")).toBe("0.05")
    expect(fromMinor(100n, "JPY")).toBe("100")
    expect(fromMinor(1234n, "KWD")).toBe("1.234")
    expect(fromMinor(-1050n, "NGN")).toBe("-10.50")
    expect(fromMinor(0n, "XOF")).toBe("0")
  })

  it.prop(
    "round trips every non-negative amount through the decimal form",
    { amount: moneyArbitrary },
    ({ amount }) => {
      const minor = amount.amount < 0n ? -amount.amount : amount.amount
      const parsed = toMinor(fromMinor(minor, amount.currency), amount.currency)
      return Option.isSome(parsed) && parsed.value === minor
    }
  )
})

describe("arithmetic", () => {
  it("adds amounts of one currency", () => {
    expect(Option.getOrThrow(add(makeMoney(1050n, "NGN"), makeMoney(250n, "NGN")))).toEqual(
      makeMoney(1300n, "NGN")
    )
  })

  it("refuses to add different currencies", () => {
    expect(Option.isNone(add(makeMoney(1050n, "NGN"), makeMoney(250n, "USD")))).toBe(true)
  })

  it("subtracts only down to zero", () => {
    expect(Option.getOrThrow(subtract(makeMoney(1050n, "NGN"), makeMoney(50n, "NGN")))).toEqual(
      makeMoney(1000n, "NGN")
    )
    expect(Option.isNone(subtract(makeMoney(50n, "NGN"), makeMoney(1050n, "NGN")))).toBe(true)
    expect(Option.isNone(subtract(makeMoney(1050n, "NGN"), makeMoney(50n, "USD")))).toBe(true)
  })

  it("compares within one currency only", () => {
    expect(Option.getOrThrow(compare(makeMoney(1n, "EUR"), makeMoney(2n, "EUR")))).toBe(-1)
    expect(Option.getOrThrow(compare(makeMoney(2n, "EUR"), makeMoney(2n, "EUR")))).toBe(0)
    expect(Option.getOrThrow(compare(makeMoney(3n, "EUR"), makeMoney(2n, "EUR")))).toBe(1)
    expect(Option.isNone(compare(makeMoney(1n, "EUR"), makeMoney(2n, "USD")))).toBe(true)
  })

  it("recognizes zero", () => {
    expect(isZero(makeMoney(0n, "XAF"))).toBe(true)
    expect(isZero(makeMoney(1n, "XAF"))).toBe(false)
  })

  it("sums a single-currency list and rejects a mixed or empty one", () => {
    expect(
      Option.getOrThrow(sum([makeMoney(100n, "KES"), makeMoney(250n, "KES")]))
    ).toEqual(makeMoney(350n, "KES"))
    expect(Option.isNone(sum([]))).toBe(true)
    expect(Option.isNone(sum([makeMoney(100n, "KES"), makeMoney(250n, "GHS")]))).toBe(true)
  })

  it.prop(
    "never mixes currencies",
    { left: moneyArbitrary, right: moneyArbitrary },
    ({ left, right }) => {
      if (left.currency === right.currency) {
        return Option.isSome(add(left, right))
      }
      return Option.isNone(add(left, right)) && Option.isNone(subtract(left, right))
    }
  )

  it.prop(
    "subtraction never produces a negative amount",
    { left: moneyArbitrary, right: moneyArbitrary },
    ({ left, right }) => {
      const result = subtract(left, right)
      return Option.isNone(result) || result.value.amount >= 0n
    }
  )

  it.prop(
    "add then subtract returns the original non-negative left side",
    { left: moneyArbitrary, right: moneyArbitrary },
    ({ left, right }) => {
      if (left.amount < 0n) {
        return true
      }
      const added = add(left, right)
      if (Option.isNone(added)) {
        return true
      }
      const back = subtract(added.value, right)
      return Option.isSome(back) && back.value.amount === left.amount
    }
  )

  it.prop(
    "every amount survives a JSON encode and decode round trip",
    { amount: moneyArbitrary },
    ({ amount }) => {
      const json = JSON.stringify(encodeMoney(amount))
      const decoded = decodeMoney(JSON.parse(json))
      return decoded.amount === amount.amount && decoded.currency === amount.currency
    }
  )

  it("writes the amount as a decimal string in JSON", () => {
    expect(encodeMoney(makeMoney(1050n, "NGN"))).toEqual({ amount: "1050", currency: "NGN" })
  })
})

describe("formatMoney", () => {
  it("writes each currency with its own decimals", () => {
    expect(formatMoney(makeMoney(2_450_000n, "NGN"))).toBe("NGN 24,500.00")
    expect(formatMoney(makeMoney(4_200_000n, "XOF"))).toBe("XOF 4,200,000")
    expect(formatMoney(makeMoney(-1050n, "EUR"))).toBe("EUR -10.50")
  })
})
