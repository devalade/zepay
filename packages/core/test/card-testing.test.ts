import { expect, it } from "@effect/vitest"
import { addressCountedAs, cardTestingReason, walletTestingReason } from "../src/fraud/card-testing.ts"
import type { CardTries } from "../src/fraud/card-testing.ts"

const quiet: CardTries = { card: { unpaid: 0 }, address: { unpaid: 0, paid: 0 }, seller: { declined: 0, paid: 0 } }
const attack = { declined: 20, paid: 3 }

const reason = (part: Partial<CardTries>) => cardTestingReason({ ...quiet, ...part })

it("gives one card five tries an hour", () => {
  expect(reason({ card: { unpaid: 4 } })).toBeUndefined()
  expect(reason({ card: { unpaid: 5 } })).toBe("This card was tried 5 times in the last hour without a payment.")
})

it("gives one address ten", () => {
  expect(reason({ address: { unpaid: 9, paid: 0 } })).toBeUndefined()
  expect(reason({ address: { unpaid: 10, paid: 0 } })).toBe(
    "10 card payments from this internet address did not go through in the last hour."
  )
})

it("lets a crowd behind one address pay", () => {
  expect(reason({ address: { unpaid: 30, paid: 30 } })).toBeUndefined()
  expect(reason({ address: { unpaid: 31, paid: 30 } })).toBeDefined()
})

it("lowers both limits while the seller is attacked", () => {
  expect(reason({ card: { unpaid: 1 }, address: { unpaid: 1, paid: 0 }, seller: attack })).toBeUndefined()
  expect(reason({ card: { unpaid: 2 }, seller: attack })).toBe(
    "Someone is testing stolen cards on your pages. This card was tried 2 times in the last hour without a payment."
  )
  expect(reason({ address: { unpaid: 2, paid: 0 }, seller: attack })).toBeDefined()
})

it("does not call a busy day an attack", () => {
  expect(reason({ card: { unpaid: 2 }, seller: { declined: 19, paid: 0 } })).toBeUndefined()
  expect(reason({ card: { unpaid: 2 }, seller: { declined: 60, paid: 400 } })).toBeUndefined()
})

it("never refuses a new card from a new address, however large the attack", () => {
  expect(reason({ seller: { declined: 10_000, paid: 0 } })).toBeUndefined()
})

it("counts a whole IPv6 network as one address", () => {
  const network = "2001:db8:0:7::/64"
  expect(addressCountedAs("2001:db8:0:7:1:2:3:4")).toBe(network)
  expect(addressCountedAs("2001:0DB8:0000:0007::9")).toBe(network)
  expect(addressCountedAs("2001:db8::1")).toBe("2001:db8:0:0::/64")
  expect(addressCountedAs("::1")).toBe("0:0:0:0::/64")
  expect(addressCountedAs(" 41.85.160.7 ")).toBe("41.85.160.7")
})

const reasonFor = (unpaid: number, paid: number) => walletTestingReason({ address: { unpaid, paid } })

it("stops an address that sends mobile money prompts nobody pays", () => {
  expect(reasonFor(19, 0)).toBeUndefined()
  expect(reasonFor(20, 0)).toBe(
    "20 mobile money payments from this internet address were not paid in the last hour."
  )
  expect(reasonFor(60, 20)).toBeUndefined()
  expect(reasonFor(61, 20)).toBeDefined()
})
